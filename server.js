const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { SerialPort } = require('serialport');
const ModbusRTU = require('modbus-serial');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createObjectCsvWriter } = require('csv-writer');

// Directorio de exportaciones: usa Documentos del usuario para que sea permanente y fácil de hallar
const EXPORTS_DIR = path.join(os.homedir(), 'Documents', 'DSSP_Reportes');
if (!fs.existsSync(EXPORTS_DIR)) {
    fs.mkdirSync(EXPORTS_DIR, { recursive: true });
}
console.log(`Reportes permanentes se guardarán en: ${EXPORTS_DIR}`);

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use('/exports', express.static(EXPORTS_DIR));

const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

const client = new ModbusRTU();
let isConnected = false;
let isSimulated = false;
let pollingInterval = null;
let currentTest = null;
let testData = [];
let maxPressure = 0;

// API to list serial ports
app.get('/api/ports', async (req, res) => {
    try {
        const ports = await SerialPort.list();
        res.json(ports);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Start/Stop Polling
app.post('/api/connect', async (req, res) => {
    const { port, baudRate, slaveId, simulate } = req.body;

    if (isConnected) {
        if (!isSimulated) await client.close();
        isConnected = false;
    }

    if (simulate) {
        isSimulated = true;
        isConnected = true;
        return res.json({ success: true, message: 'Simulation mode active' });
    }

    console.log(`Intentando conectar a ${port} con baudRate ${baudRate}...`);
    try {
        isSimulated = false;
        await client.connectRTUBuffered(port, { baudRate: parseInt(baudRate) });
        client.setID(parseInt(slaveId));
        isConnected = true;
        console.log(`Conexión exitosa a ${port}`);
        res.json({ success: true });
    } catch (err) {
        console.error(`Error al conectar a ${port}:`, err.message);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/disconnect', async (req, res) => {
    try {
        if (pollingInterval) clearInterval(pollingInterval);
        await client.close();
        isConnected = false;
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Test management
app.post('/api/test/start', (req, res) => {
    const { tag, serial, model, size, setPressure, norma, orifice, type, minRange, maxRange, unit, interval, channel } = req.body;
    currentTest = {
        tag,
        serial,
        model,
        size,
        setPressure,
        norma,
        orifice,
        type,
        startTime: new Date(),
        minRange,
        maxRange,
        unit,
        channel: channel !== undefined ? parseInt(channel) : (type === 'VPV' ? 0 : 2),
        interval: interval || 1000
    };
    testData = [];
    maxPressure = 0;

    if (pollingInterval) clearInterval(pollingInterval);

    pollingInterval = setInterval(async () => {
        if (!isConnected) return;

        try {
            let rawValue;
            let mA;
            if (isSimulated) {
                // Simulation of multiple channels
                const elapsed = (Date.now() - currentTest.startTime) / 1000;
                const setP = parseFloat(currentTest.type === 'VPV' ? (currentTest.phase === 1 ? currentTest.setPressure : currentTest.setPressureVac) : currentTest.setPressure) || 10;
                
                let simulatedPressure;
                if (elapsed < 10) {
                    simulatedPressure = (elapsed / 10) * (setP * 1.05);
                } else if (elapsed < 15) {
                    simulatedPressure = (setP * 1.05) - ((elapsed - 10) * (setP * 0.1));
                } else {
                    simulatedPressure = (setP * 0.9) + (Math.random() * (setP * 0.01));
                }

                const sMax = currentTest.maxRange !== undefined && currentTest.maxRange !== '' ? parseFloat(currentTest.maxRange) : (setP * 1.5);
                mA = 4 + (Math.abs(simulatedPressure) / Math.abs(sMax)) * 16;
                const pressure = simulatedPressure;
                
                if (currentTest.type === 'VPV' && currentTest.phase === 2) {
                    if (pressure < maxPressure) maxPressure = pressure;
                } else {
                    if (pressure > maxPressure) maxPressure = pressure;
                }

                // Simulate all channels for comparison
                const channelsData = Array.from({ length: 8 }, (_, i) => {
                    const simM = 4 + Math.random() * 16;
                    return { channel: i, mA: simM.toFixed(3), raw: Math.floor(Math.random() * 65535) };
                });
                // Put current simulated data into the target channel
                channelsData[currentTest.channel || 0] = { channel: currentTest.channel || 0, mA: mA.toFixed(3), raw: 0 };

                const entry = {
                    timestamp: new Date().toISOString(),
                    date: new Date().toLocaleDateString(),
                    time: new Date().toLocaleTimeString(),
                    raw: 0,
                    mA: mA.toFixed(3),
                    pressure: pressure.toFixed(4),
                    maxPressure: maxPressure.toFixed(4),
                    unit: currentTest.unit,
                    channels: channelsData
                };

                testData.push(entry);
                io.emit('data', entry);
                return;
            } else {
                const data = await client.readHoldingRegisters(0, 8);
                
                let channel = currentTest.channel !== undefined ? parseInt(currentTest.channel) : (currentTest.type === 'VPV' ? (currentTest.phase === 2 ? 1 : 0) : 2);
                let sensorMin = currentTest.minRange !== undefined && currentTest.minRange !== '' ? parseFloat(currentTest.minRange) : 0;
                let sensorMax = currentTest.maxRange !== undefined && currentTest.maxRange !== '' ? parseFloat(currentTest.maxRange) : 100;

                const channelsData = data.data.map((val, i) => {
                    let chMA;
                    if (i === 1) { // Vacuum
                        chMA = 20 - (val / 65535) * 16;
                    } else {
                        chMA = 4 + (val / 65535) * 16;
                    }
                    return { channel: i, mA: chMA.toFixed(3), raw: val };
                });

                const adamValue = data.data[channel];
                mA = parseFloat(channelsData[channel].mA);
                rawValue = adamValue;

                const pressure = mapValue(mA, 4, 20, sensorMin, sensorMax);
                
                if (currentTest.type === 'VPV' && currentTest.phase === 2) {
                    if (pressure < maxPressure) maxPressure = pressure;
                } else {
                    if (pressure > maxPressure) maxPressure = pressure;
                }

                const entry = {
                    timestamp: new Date().toISOString(),
                    date: new Date().toLocaleDateString(),
                    time: new Date().toLocaleTimeString(),
                    raw: rawValue,
                    mA: mA.toFixed(3),
                    pressure: pressure.toFixed(4),
                    maxPressure: maxPressure.toFixed(4),
                    unit: currentTest.unit,
                    channels: channelsData
                };

                testData.push(entry);
                io.emit('data', entry);
            }

        } catch (err) {
            console.error('Modbus Error:', err.message);
            io.emit('error', err.message);
        }
    }, req.body.interval || 1000);

    res.json({ success: true });
});

app.post('/api/test/stop', async (req, res) => {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = null;
    res.json({ success: true });
});

app.get('/api/test/download/:filename', (req, res) => {
    const filePath = path.join(EXPORTS_DIR, req.params.filename);
    if (fs.existsSync(filePath)) {
        res.setHeader('Content-Type', 'application/pdf');
        res.download(filePath, req.params.filename);
    } else {
        res.status(404).send('Archivo no encontrado');
    }
});

app.post('/api/test/export', async (req, res) => {
    if (testData.length === 0) return res.status(400).json({ error: 'No data to export' });

    const fileName = `Reporte_${currentTest.tag}_${Date.now()}.csv`.replace(/ /g, '_');
    const filePath = path.join(__dirname, 'exports', fileName);

    if (!fs.existsSync(path.join(__dirname, 'exports'))) {
        fs.mkdirSync(path.join(__dirname, 'exports'));
    }

    // Write metadata first
    const metadataHeader = `CERTIFICADO DE CALIBRACION\n` +
        `FECHA: ${new Date().toLocaleDateString()}\n` +
        `TAG: ${currentTest.tag}\n` +
        `No SERIE: ${currentTest.serial}\n` +
        `MODELO: ${currentTest.model}\n` +
        `TAMANO: ${currentTest.size}\n` +
        `PRESION AJUSTE: ${currentTest.setPressure} ${currentTest.unit}\n` +
        `NORMA: ${currentTest.norma}\n\n`;

    fs.writeFileSync(filePath, metadataHeader);

    const csvWriter = createObjectCsvWriter({
        path: filePath,
        append: true,
        header: [
            { id: 'timestamp', title: 'Timestamp' },
            { id: 'date', title: 'Fecha' },
            { id: 'time', title: 'Hora' },
            { id: 'raw', title: 'mA raw' },
            { id: 'mA', title: 'mA' },
            { id: 'pressure', title: `Presion (${currentTest.unit})` },
        ]
    });

    try {
        await csvWriter.writeRecords(testData);
        res.json({ success: true, file: fileName });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/test/export/multi', async (req, res) => {
    const { metadata, tests } = req.body;
    if (!tests || tests.length === 0) return res.status(400).json({ error: 'No data to export' });

    const fileName = `Reporte_Final_${metadata.tag}_${Date.now()}.csv`.replace(/ /g, '_');
    const filePath = path.join(__dirname, 'exports', fileName);

    if (!fs.existsSync(path.join(__dirname, 'exports'))) {
        fs.mkdirSync(path.join(__dirname, 'exports'));
    }

    // Header Metadata
    let content = `CERTIFICADO DE CALIBRACION - REPORTE FINAL\n` +
        `FECHA: ${new Date().toLocaleDateString()}\n` +
        `TAG: ${metadata.tag}\n` +
        `No SERIE: ${metadata.serial}\n` +
        `MODELO: ${metadata.model}\n` +
        `TAMANO: ${metadata.size}\n` +
        `PRESION AJUSTE: ${metadata.setPressure} ${metadata.unit}\n` +
        `NORMA: ${metadata.norma}\n` +
        `ORIFICIO: ${metadata.orifice}\n` +
        `MEDIO: ${metadata.medio}\n` +
        `MANOMETRO: ${metadata.manometro}\n\n`;

    fs.writeFileSync(filePath, content);

    // For each test, write a summary and then its data
    for (const test of tests) {
        let testSummary = `\nPRUEBA No: ${test.index}\n` +
            `HORA: ${test.timestamp}\n` +
            `PRESION APERTURA: ${test.opening} ${metadata.unit}\n` +
            `ESTADO: ${test.status}\n` +
            `COMENTARIOS: ${test.comment || 'N/A'}\n\n` +
            `Timestamp,Hora,Presion (${metadata.unit})\n`;
        
        fs.appendFileSync(filePath, testSummary);

        const rows = test.chartData.map(d => `${d.timestamp},${d.time},${d.pressure}`).join('\n');
        fs.appendFileSync(filePath, rows + '\n');
    }

    res.json({ success: true, file: fileName });
});


// Endpoint to receive a base64 PDF from the client, save it to disk, and serve with correct filename
app.post('/api/pdf/save', (req, res) => {
    const { pdfBase64, fileName } = req.body;

    if (!pdfBase64 || !fileName) {
        return res.status(400).json({ error: 'Faltan datos: pdfBase64 o fileName' });
    }

    const safeFileName = fileName
        .replace(/\s+/g, '_')
        .replace(/[\/\\?%*:|"<>]/g, '-');

    const filePath = path.join(EXPORTS_DIR, safeFileName);

    try {
        const buffer = Buffer.from(pdfBase64, 'base64');
        fs.writeFileSync(filePath, buffer);
        console.log(`PDF guardado en: ${filePath}`);
        res.json({ success: true, fileName: safeFileName, savedTo: filePath });
    } catch (err) {
        console.error('Error guardando PDF:', err.message);
        res.status(500).json({ error: err.message });
    }
});

function mapValue(x, in_min, in_max, out_min, out_max) {
    return (x - in_min) * (out_max - out_min) / (in_max - in_min) + out_min;
}

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
