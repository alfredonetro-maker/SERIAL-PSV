import React, { useState, useEffect, useRef, useMemo } from 'react';
import io from 'socket.io-client';
import { 
  Activity, Download, Play, Square, RefreshCcw, 
  Monitor, ClipboardCheck, Gauge as GaugeIcon,
  CheckCircle2, XCircle, AlertCircle, FileText, Plus, Minus, ArrowLeft, ArrowRight
} from 'lucide-react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
} from 'chart.js';
import annotationPlugin from 'chartjs-plugin-annotation';
import { Line } from 'react-chartjs-2';
import _ from 'lodash';

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler,
  annotationPlugin
);

const socket = io();

const UNIT_CONVERSIONS = {
  'kg/cm2': { psi: 14.2233, kPa: 98.0665, bar: 0.980665, 'kg/cm2': 1, inH2O: 393.701, 'oz/in2': 227.573 },
  'inH2O': { psi: 0.036127, kPa: 0.249089, 'inH2O': 1, bar: 0.00249089, 'kg/cm2': 0.00254, 'oz/in2': 0.578037 },
  'bar': { psi: 14.5038, kPa: 100, bar: 1, 'kg/cm2': 1.01972, inH2O: 401.463, 'oz/in2': 232.06 },
  'psi': { psi: 1, 'kg/cm2': 0.070307, bar: 0.0689476, inH2O: 27.6799, 'oz/in2': 16 },
  'oz/in2': { psi: 0.0625, 'oz/in2': 1, inH2O: 1.72999, bar: 0.00430922, 'kg/cm2': 0.00439418 }
};

const AnalogGauge = ({ value, max, unit, color }) => {
  const safeMax = Math.abs(max) || 1;
  const absValue = Math.abs(parseFloat(value) || 0);
  const percentage = Math.min(1, absValue / safeMax);
  
  const dashArray = 329.8; // 270 grados de circunferencia para r=70
  const arcLength = dashArray * percentage;
  
  // Calcular posición del círculo al final del arco
  const startAngle = 135; // Inicio en grados (coincide con M 50 150)
  const angle = startAngle + (percentage * 270);
  const rad = (angle * Math.PI) / 180;
  const dotX = 100 + 70 * Math.cos(rad);
  const dotY = 100 + 70 * Math.sin(rad);
  
  return (
    <div className="gauge-container" style={{ position: 'relative', width: '200px', height: '160px' }}>
      <svg width="200" height="160" viewBox="0 0 200 160" style={{ filter: `drop-shadow(0 0 10px ${color}66)` }}>
        <path d="M 50 150 A 70 70 0 1 1 150 150" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="14" strokeLinecap="round" />
        <path d="M 50 150 A 70 70 0 1 1 150 150" fill="none" stroke={color} strokeWidth="14" strokeLinecap="round" 
              strokeDasharray={`${arcLength} ${dashArray}`} style={{ transition: 'stroke-dasharray 0.3s ease-out' }} />
        <circle cx={dotX} cy={dotY} r="6" fill="var(--bg-dark)" stroke={color} strokeWidth="3" style={{ transition: 'all 0.3s ease-out' }} />
      </svg>
      <div style={{ position: 'absolute', top: '55%', left: '50%', transform: 'translate(-50%, -50%)', textAlign: 'center', width: '100%' }}>
         <div style={{ fontSize: '2.2rem', fontWeight: '800', color: '#fff', textShadow: `0 0 15px rgba(255,255,255,0.2)` }}>{value}</div>
         <div style={{ fontSize: '0.9rem', color: 'var(--text-dim)', letterSpacing: '1px', textTransform: 'uppercase' }}>{unit}</div>
      </div>
    </div>
  );
};

const VALVE_SIZES_PSV = [
  '2" 300# X 3" 150#',
  '1.5" 300# X 2" 150#',
  '2" 300# X 2" 150#',
  '2" 300# X 1.5" 150#',
  '1.5" 300# X 3" 150#',
  '3" 600# X 4" 300#'
];

const VALVE_SIZES_VPV = [
  '2" 150#',
  '3" 150#',
  '4" 150#',
  '6" 150#',
  '8" 150#',
  '10" 150#'
];

const PATRON_LIBRARY = [
  { id: 'custom', name: 'Personalizado / Manual', marca: '', rango: '', serial: '', cert: '', vence: '' },
  { id: 'endress', name: 'ENDRESS+HAUSER (VPV)', marca: 'ENDRESS+HAUSER', rango: '0 - 100 in H2O', serial: 'P2100050 57080413', cert: 'FSPR-CCPT-06012/26', vence: '2027-03-09' }
];

function App() {
  const [appState, setAppState] = useState('setup'); 
  const [ports, setPorts] = useState([]);
  const [config, setConfig] = useState({ port: '', baudRate: 9600, slaveId: 1 });
  const [hardwareConfig, setHardwareConfig] = useState({
    vpvPres: { channel: 0, min: 0, max: 30, unit: 'inH2O' },
    vpvVac: { channel: 1, min: 0, max: -0.1, unit: 'bar' },
    psv: { channel: 2, min: 0, max: 1000, unit: 'psi' }
  });
  
  const [testMetadata, setTestMetadata] = useState({
    type: 'PSV', tag: 'SIN TAG', serial: 'AS-11149', model: '56HBA4-BDF-SO',
    size: VALVE_SIZES_PSV[0], setPressure: '8', setPressureVac: '-2',
    unit: 'psi', norma: 'ASME Secc. VIII', orifice: 'H', medio: 'Nitrógeno', manometro: 'MD-004/16',
    rangeMin: '0', rangeMax: '1000', calibrationPoints: '5',
    date: new Date().toISOString().split('T')[0],
    instalacion: '', ot: '', ubicacion: '', marca: '',
    patronMarca: '', patronRango: '', patronSerial: '', patronCert: '', patronVence: '',
    fluidIn: true, shockAbs: false, zeroStop: true
  });

  const [calibrationPhase, setCalibrationPhase] = useState('INICIAL'); // 'INICIAL' o 'FINAL'
  const [initialCalibrationData, setInitialCalibrationData] = useState([]);
  const [finalCalibrationData, setFinalCalibrationData] = useState([]);

  const [calibrationData, setCalibrationData] = useState([]);
  const [currentCalPointIndex, setCurrentCalPointIndex] = useState(0);

  const expectedPercentages = useMemo(() => {
    if (testMetadata.type !== 'MANOMETRO' && testMetadata.type !== 'MANOGRAFO' && testMetadata.type !== 'OTROS') return [];
    const pts = parseInt(testMetadata.calibrationPoints) || 5;
    if (pts < 2) return [0, 100, 0];
    const step = 100 / (pts - 1);
    const up = Array.from({ length: pts }, (_, i) => i * step);
    const down = [...up].reverse().slice(1);
    return [...up, ...down];
  }, [testMetadata.type, testMetadata.calibrationPoints]);

  const [currentTestIndex, setCurrentTestIndex] = useState(1);
  const [completedTests, setCompletedTests] = useState([]);
  const [isConnected, setIsConnected] = useState(false);
  const [isPolling, setIsPolling] = useState(false);
  const [data, setData] = useState([]);
  const [currentValue, setCurrentValue] = useState({ mA: 0, pressure: 0 });
  const [peaks, setPeaks] = useState({ opening: 0, closing: 0 });
  const [comparisonData, setComparisonData] = useState([]); // Stores data for CH0 and CH1 comparison


  const [testResult, setTestResult] = useState({ status: 'Aceptada', comment: '', closingPressure: 0 });
  const [showResultDialog, setShowResultDialog] = useState(false);
  const [showSensorConfig, setShowSensorConfig] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  const isPollingRef = useRef(isPolling);
  useEffect(() => { isPollingRef.current = isPolling; }, [isPolling]);
  const chartRef = useRef(null);
  const testStartTimeRef = useRef(null);
  
  const sensorConfig = {
    VPV: [
      { min: hardwareConfig.vpvPres.min, max: hardwareConfig.vpvPres.max, sensorUnit: hardwareConfig.vpvPres.unit, color: '#00f2ff', units: ['inH2O', 'oz/in2'] },
      { min: hardwareConfig.vpvVac.min, max: hardwareConfig.vpvVac.max, sensorUnit: hardwareConfig.vpvVac.unit, color: '#00f2ff', units: ['inH2O', 'bar'] }
    ],
    PSV: { min: hardwareConfig.psv.min, max: hardwareConfig.psv.max, sensorUnit: hardwareConfig.psv.unit, color: '#ff8c00', units: ['psi', 'kg/cm2'] }
  };

  useEffect(() => {
    fetchPorts();
    socket.on('data', (entry) => {
      if (!isPollingRef.current || isReviewing) return;
      const sConf = testMetadata.type === 'VPV' ? sensorConfig.VPV[currentTestIndex - 1] : sensorConfig.PSV;
      const conversionRate = UNIT_CONVERSIONS[sConf.sensorUnit]?.[testMetadata.unit] || 1;
      const convertedPressure = parseFloat(entry.pressure) * conversionRate;
      const convertedMax = parseFloat(entry.maxPressure) * conversionRate;

      setData(prev => {
        if (!testStartTimeRef.current) testStartTimeRef.current = Date.now();
        const elapsed = ((Date.now() - testStartTimeRef.current) / 1000).toFixed(1);
        return _.takeRight([...prev, { 
          ...entry, 
          pressure: convertedPressure, 
          elapsed
        }], 500);
      });
      
      setCurrentValue({ mA: entry.mA, pressure: convertedPressure.toFixed(2) });
      setPeaks(prev => ({ opening: convertedMax.toFixed(2), closing: prev.closing }));

      // Handle Comparison Mode specifically
      if (appState === 'comparison' && entry.channels) {
        const ch0 = entry.channels[0];
        const ch1 = entry.channels[1];
        
        // Map values for comparison
        // Pressure transmitter CH0: -10 to 30 inH2O
        // Vacuum transmitter CH1: -1 to 0 bar (converted to inH2O)
        
        const p0 = ((parseFloat(ch0.mA) - 4) / 16) * (30 - (-10)) + (-10);
        
        // CH1 is vacuum, usually 4mA = max vacuum, 20mA = 0. 
        // But our server already handle the inversion for CH1 if real hardware.
        // Let's assume hardwareConfig settings for mapping.
        const vVacMin = parseFloat(hardwareConfig.vpvVac.min); // e.g. 0
        const vVacMax = parseFloat(hardwareConfig.vpvVac.max); // e.g. -0.1 (bar)
        const p1Raw = ((parseFloat(ch1.mA) - 4) / 16) * (vVacMax - vVacMin) + vVacMin;
        
        // Convert p1 (bar) to inH2O for comparison
        const conv1 = UNIT_CONVERSIONS['bar']?.['inH2O'] || 1;
        const p1 = p1Raw * conv1;

        setComparisonData(prev => {
          const elapsed = ((Date.now() - testStartTimeRef.current) / 1000).toFixed(1);
          return _.takeRight([...prev, { elapsed, p0, p1 }], 300);
        });
      }
    });
    return () => socket.off('data');
  }, [testMetadata.unit, testMetadata.type, hardwareConfig, currentTestIndex, isReviewing]);


  const fetchPorts = async () => {
    try {
      const res = await fetch('/api/ports');
      const data = await res.json();
      setPorts(data);
      if (data.length > 0 && !config.port) {
        setConfig(prev => ({ ...prev, port: data[0].path }));
      }
    } catch (err) {}
  };

  const handleConnect = async (simulate = false) => {
    try {
      const res = await fetch('/api/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...config, simulate })
      });
      const result = await res.json();
      if (result.success) {
        setIsConnected(true);
        setAppState('wizard');
      } else {
        alert('Error: ' + (result.error || 'No se pudo conectar al hardware'));
      }
    } catch (err) { alert('Error de conexión con el servidor'); }
  };

  const startTest = async () => {
    const isVPV = testMetadata.type === 'VPV';
    const sConf = isVPV ? sensorConfig.VPV[currentTestIndex - 1] : sensorConfig.PSV;
    const testChannel = isVPV ? (currentTestIndex === 1 ? hardwareConfig.vpvPres.channel : hardwareConfig.vpvVac.channel) : hardwareConfig.psv.channel;
    
    let minR = sConf.min;
    let maxR = sConf.max;
    if (testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') {
       minR = parseFloat(testMetadata.rangeMin);
       maxR = parseFloat(testMetadata.rangeMax);
    }
    
    try {
      setData([]);
      setPeaks({ opening: 0, closing: 0 });
      setTestResult({ status: 'Aceptada', comment: '', closingPressure: 0, instErrorType: '' });
      setCalibrationData([]);
      setCurrentCalPointIndex(0);
      setIsReviewing(false);
      isPollingRef.current = true;
      setIsPolling(true);
      
      await fetch('/api/test/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...config, ...testMetadata,
          phase: currentTestIndex,
          minRange: minR, maxRange: maxR, unit: testMetadata.unit, channel: testChannel
        })
      });
      testStartTimeRef.current = Date.now();
      setAppState('dashboard');
    } catch (err) { alert('Error al iniciar'); }
  };

  const stopTest = async () => {
    isPollingRef.current = false;
    setIsPolling(false);
    await fetch('/api/test/stop', { method: 'POST' });
    setIsReviewing(true);
  };

  const registerCalibrationPoint = () => {
    const expectedPercent = expectedPercentages[currentCalPointIndex];
    const range = parseFloat(testMetadata.rangeMax) - parseFloat(testMetadata.rangeMin);
    const expectedPressure = parseFloat(testMetadata.rangeMin) + (range * (expectedPercent / 100));
    
    const newPt = {
       expectedPercent,
       expectedPressure,
       actualPressure: currentValue.pressure,
       mA: currentValue.mA,
       timestamp: new Date().toLocaleTimeString(),
       dataIndex: data.length > 0 ? data.length - 1 : 0
    };
    
    const newCalData = [...calibrationData, newPt];
    setCalibrationData(newCalData);
    
    if (currentCalPointIndex + 1 < expectedPercentages.length) {
       setCurrentCalPointIndex(currentCalPointIndex + 1);
    } else {
       stopTest().then(() => setShowResultDialog(true));
    }
  };

  const saveTestResult = () => {
    const opening = parseFloat(peaks.opening);
    const closing = parseFloat(testResult.closingPressure);
    const blowdown = opening > 0 ? (((opening - closing) / opening) * 100).toFixed(2) : 0;

    const resultEntry = {
      index: currentTestIndex,
      opening,
      closing,
      blowdown,
      status: testResult.status,
      comment: testResult.comment,
      timestamp: new Date().toLocaleTimeString(),
      chartData: [...data],
      calibrationData: (testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') ? [...calibrationData] : [],
      instErrorType: testResult.instErrorType,
      phase: calibrationPhase
    };

    if (testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') {
      if (calibrationPhase === 'INICIAL') {
        setInitialCalibrationData([...calibrationData]);
      } else {
        setFinalCalibrationData([...calibrationData]);
      }
    }

    setCompletedTests([...completedTests, resultEntry]);
    setIsReviewing(false);
    
    const totalNeeded = testMetadata.type === 'PSV' ? 3 : (testMetadata.type === 'VPV' ? 2 : 1);
    if (currentTestIndex < totalNeeded) {
      setCurrentTestIndex(currentTestIndex + 1);
      setShowResultDialog(false);
      setData([]);
      setPeaks({ opening: 0, closing: 0 });
      setTestResult({ status: 'Aceptada', comment: '', closingPressure: 0, instErrorType: '' });
      setCalibrationData([]);
    } else {
      setShowResultDialog(false);
      alert('Se han completado las pruebas requeridas.');
    }
  };

  const repeatCurrentTest = () => {
    setShowResultDialog(false);
    setData([]);
    setPeaks({ opening: 0, closing: 0 });
    setTestResult({ status: 'Aceptada', comment: '', closingPressure: 0, instErrorType: '' });
    setCalibrationData([]);
    setCurrentCalPointIndex(0);
    setIsReviewing(false);
  };

  const generatePDFReport = async () => {
    console.log('Iniciando generación de PDF...', testMetadata);
    try {
      const doc = new jsPDF();
      const margin = 10;
      let yPos = 15;

      // Capture chart image if available
      let chartImage = null;
      if (chartRef.current) {
        chartImage = chartRef.current.toBase64Image();
      }

      if (testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') {
        console.log('Procesando reporte de Instrumento...');
        // Premium Header (Unifying with valve design)
        doc.setFillColor(20, 25, 45);
        doc.rect(0, 0, 210, 22, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(16);
        doc.setFont('helvetica', 'bold');
        doc.text("DS SERVICIOS PETROLEROS", 105, 12, { align: 'center' });
        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        const pdfTitle = testMetadata.type === 'MANOGRAFO' ? "REPORTE DE CALIBRACIÓN DE MANÓGRAFOS" : "REPORTE DE CALIBRACIÓN DE MANÓMETROS";
        doc.text(pdfTitle, 105, 18, { align: 'center' });
        
        doc.setTextColor(0, 0, 0);
        doc.setFontSize(8);
        yPos = 30;
        doc.text(`FECHA: ${testMetadata.date || ''}`, margin, yPos);
        doc.text(`INSTALACIÓN: ${testMetadata.instalacion || 'N/A'}`, 70, yPos);
        doc.text(`ORDEN DE TRABAJO: ${testMetadata.ot || 'N/A'}`, 140, yPos);
        doc.setDrawColor(200);
        doc.line(margin, yPos + 1, 65, yPos + 1);
        doc.line(70, yPos + 1, 135, yPos + 1);
        doc.line(140, yPos + 1, 200, yPos + 1);

        yPos = 38;
        doc.setFillColor(240, 240, 240);
        doc.rect(margin, yPos, 190, 6, 'F');
        doc.setFont('helvetica', 'bold');
        doc.text("DATOS DEL EQUIPO A CALIBRAR", 105, yPos + 4.5, { align: 'center' });
        yPos += 6;

        const checklistData = [
          ["Ubicación", testMetadata.ubicacion || "N/A", "Con fluido en el interior", testMetadata.fluidIn ? "SÍ" : "NO"],
          ["TAG", testMetadata.tag || "N/A", "Con amortiguador", testMetadata.shockAbs ? "SÍ" : "NO"],
          ["Rango", `${testMetadata.rangeMin} a ${testMetadata.rangeMax} ${testMetadata.unit}`, "Con tope en cero", testMetadata.zeroStop ? "SÍ" : "NO"],
          ["Marca", testMetadata.marca || "N/A", "No. Serie", testMetadata.serial || "N/A"]
        ];
        autoTable(doc, {
          startY: yPos,
          body: checklistData,
          theme: 'grid',
          styles: { fontSize: 7, cellPadding: 1.5 },
          columnStyles: { 0: { fontStyle: 'bold', fillColor: [250, 250, 250] }, 2: { fontStyle: 'bold', fillColor: [250, 250, 250] } }
        });

        yPos = doc.lastAutoTable.finalY + 5;
        doc.setFillColor(240, 240, 240);
        doc.rect(margin, yPos, 190, 6, 'F');
        doc.text("DATOS DEL EQUIPO PATRÓN", 105, yPos + 4.5, { align: 'center' });
        yPos += 6;

        const patronData = [
          ["Marca", testMetadata.patronMarca || "N/A", "Rango", testMetadata.patronRango || "N/A"],
          ["Serie", testMetadata.patronSerial || "N/A", "Certificado", testMetadata.patronCert || "N/A"],
          ["Vigencia", testMetadata.patronVence || "N/A", "", ""]
        ];
        autoTable(doc, {
          startY: yPos,
          body: patronData,
          theme: 'grid',
          styles: { fontSize: 7, cellPadding: 1.5 },
          columnStyles: { 0: { fontStyle: 'bold', fillColor: [250, 250, 250] }, 2: { fontStyle: 'bold', fillColor: [250, 250, 250] } }
        });

        const unit = (testMetadata.unit || 'psi').toUpperCase();
        const instName = testMetadata.type === 'MANOGRAFO' ? 'Manógrafo' : 'Manómetro';

        const drawCalibrationTables = (title, dataSet, startY) => {
          if (!dataSet || dataSet.length === 0) return startY;
          
          doc.setFillColor(20, 25, 45);
          doc.rect(margin, startY, 190, 6, 'F');
          doc.setTextColor(255, 255, 255);
          doc.setFont('helvetica', 'bold');
          doc.text(title, 105, startY + 4.5, { align: 'center' });
          doc.setTextColor(0, 0, 0);
          
          const mid = Math.ceil(dataSet.length / 2);
          const ascData = dataSet.slice(0, mid);
          const descData = dataSet.slice(mid - 1);

          const formatTableData = (subset) => subset.map(pt => [
            `${pt.expectedPercent}%`,
            parseFloat(pt.expectedPressure || 0).toFixed(2),
            parseFloat(pt.actualPressure || 0).toFixed(2)
          ]);

          autoTable(doc, {
            startY: startY + 8,
            head: [["Patrón %", `Patrón ${unit}`, `${instName} ${unit}`]],
            body: formatTableData(ascData),
            theme: 'grid',
            margin: { right: 110 },
            styles: { fontSize: 7, cellPadding: 1.5, halign: 'center' },
            headStyles: { fillColor: [240, 240, 240], textColor: 0, fontStyle: 'bold' }
          });

          const leftY = doc.lastAutoTable ? doc.lastAutoTable.finalY : startY + 8;

          autoTable(doc, {
            startY: startY + 8,
            head: [["Patrón %", `Patrón ${unit}`, `${instName} ${unit}`]],
            body: formatTableData(descData),
            theme: 'grid',
            margin: { left: 110 },
            styles: { fontSize: 7, cellPadding: 1.5, halign: 'center' },
            headStyles: { fillColor: [240, 240, 240], textColor: 0, fontStyle: 'bold' }
          });
          
          return Math.max(leftY, doc.lastAutoTable ? doc.lastAutoTable.finalY : leftY);
        };

        yPos = (doc.lastAutoTable ? doc.lastAutoTable.finalY : yPos) + 8;
        if (initialCalibrationData && initialCalibrationData.length > 0) {
          yPos = drawCalibrationTables("REGISTRO DE DATOS INICIALES (AS FOUND)", initialCalibrationData, yPos);
        }

        // Tipo de Error Section
        if (testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') {
          yPos += 12;
          doc.setFontSize(8);
          doc.setFont('helvetica', 'bold');
          doc.text("Tipo de error detectado:", margin, yPos);
          doc.setFont('helvetica', 'normal');
          
          const errors = ["Error de cero", "Error de angularidad", "Error de rango"];
          let xErr = margin + 40;
          errors.forEach(err => {
            const isSelected = testResult.instErrorType === err;
            doc.text(err, xErr, yPos);
            doc.line(xErr + doc.getTextWidth(err) + 2, yPos, xErr + doc.getTextWidth(err) + 15, yPos);
            if (isSelected) {
              doc.setFont('zapfdingbats');
              doc.text("4", xErr + doc.getTextWidth(err) + 5, yPos - 1); // Checkmark
              doc.setFont('helvetica', 'normal');
            }
            xErr += 50;
          });
        }

        if (finalCalibrationData && finalCalibrationData.length > 0) {
          yPos += 10;
          if (yPos > 220) { doc.addPage(); yPos = 20; }
          yPos = drawCalibrationTables("REGISTRO DE DATOS FINALES (AS LEFT)", finalCalibrationData, yPos);
        }

        // ADDED: Chart image for instrumentation
        if (chartImage) {
          yPos += 10;
          if (yPos > 180) { doc.addPage(); yPos = 25; }
          
          doc.setFillColor(240, 240, 240);
          doc.rect(margin, yPos, 190, 6, 'F');
          doc.setFont('helvetica', 'bold');
          doc.text("COMPORTAMIENTO GRÁFICO DE CALIBRACIÓN", 105, yPos + 4.5, { align: 'center' });
          yPos += 8;
          
          doc.addImage(chartImage, 'PNG', margin + 5, yPos, 180, 60);
          yPos += 65;
        }

        // Footer
        yPos = Math.max(yPos + 15, 255);
        if (yPos > 275) { doc.addPage(); yPos = 30; }
        
        doc.setFont('helvetica', 'bold');
        doc.text("OBSERVACIONES:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(testResult.comment || "NINGUNA", margin + 30, yPos);
        doc.line(margin + 28, yPos + 1, 200, yPos + 1);

        yPos += 20;
        doc.setDrawColor(0);
        doc.line(30, yPos, 90, yPos);
        doc.line(120, yPos, 180, yPos);
        doc.setFontSize(8);
        doc.text("REALIZÓ (FIRMA)", 60, yPos + 5, { align: 'center' });
        doc.text("REVISÓ / APROBÓ", 150, yPos + 5, { align: 'center' });

        // Use the exact naming format from previous successful runs
        const fileName = `Certificado_DSSP_${testMetadata.tag || testMetadata.serial || 'SIN_TAG'}.pdf`
          .replace(/\s+/g, '_')
          .replace(/[\/\\?%*:|"<>]/g, '-');

        doc.setProperties({
          title: fileName,
          subject: 'Certificado de Calibración',
          author: 'DS Servicios Petroleros'
        });

        // Send PDF to server — server will respond with proper Content-Disposition header
        // This guarantees Chrome uses the correct filename (no UUID)
        console.log('Enviando certificado al servidor:', fileName);
        const pdfBase64 = doc.output('datauristring').split(',')[1];
        const saveRes = await fetch('/api/pdf/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pdfBase64, fileName })
        });
        const saveData = await saveRes.json();
        if (saveData.success) {
          // Force download using a hidden link to the direct backend URL
          // This bypasses any proxy issues and ensures the filename is preserved in the Downloads folder
          const link = document.createElement('a');
          link.href = `http://localhost:3001/api/test/download/${saveData.fileName}`;
          link.download = saveData.fileName;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        } else {
          alert('Error al guardar el PDF: ' + (saveData.error || 'Error desconocido'));
        }
        
        return;
      }

      // Header - COMPACTED (Original Report)
      doc.setFillColor(20, 25, 45);
      doc.rect(0, 0, 210, 22, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(16);
      doc.setFont('helvetica', 'bold');
      doc.text("DS SERVICIOS PETROLEROS", 105, 12, { align: 'center' });
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      const subTitle = testMetadata.type === 'PSV' ? "REPORTE DE CALIBRACIÓN DE VÁLVULAS DE SEGURIDAD" : "REPORTE DE CALIBRACIÓN DE VÁLVULAS DE PRESIÓN Y VACÍO";
      doc.text(subTitle, 105, 18, { align: 'center' });
      
      yPos = 28;
      doc.setTextColor(0, 0, 0);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.text("INFORMACIÓN TÉCNICA DEL EQUIPO", margin, yPos);
      yPos += 2;
      doc.setLineWidth(0.4);
      doc.line(margin, yPos, 200, yPos);
      yPos += 4;

      const metaData = [
        ["TAG:", testMetadata.tag || 'N/A', "SERIE:", testMetadata.serial || 'N/A', "MODELO:", testMetadata.model || 'N/A'],
        ["TAMAÑO:", testMetadata.size || 'N/A', testMetadata.type === 'PSV' ? "ORIF.:" : "NORMA:", testMetadata.type === 'PSV' ? testMetadata.orifice : testMetadata.norma, "FECHA:", testMetadata.date || ''],
        ["P. AJUSTE:", testMetadata.type === 'VPV' ? `P: ${testMetadata.setPressure} / V: ${testMetadata.setPressureVac} ${testMetadata.unit}` : `${testMetadata.setPressure} ${testMetadata.unit}`, "MEDIO:", testMetadata.medio || 'N/A', "INSTR.:", testMetadata.manometro || 'N/A']
      ];

      autoTable(doc, {
        startY: yPos,
        body: metaData,
        theme: 'plain',
        styles: { fontSize: 7, cellPadding: 0.5 },
        columnStyles: { 0: { fontStyle: 'bold' }, 2: { fontStyle: 'bold' }, 4: { fontStyle: 'bold' } }
      });

      if (testMetadata.type === 'VPV' || testMetadata.type === 'PSV') {
        yPos = doc.lastAutoTable.finalY + 2;
        doc.setFontSize(7);
        doc.setFont('helvetica', 'bold');
        doc.text("EQUIPO PATRÓN:", margin, yPos + 3);
        doc.setFont('helvetica', 'normal');
        doc.text(`${testMetadata.patronMarca} Rango: ${testMetadata.patronRango} S/N: ${testMetadata.patronSerial} Cert: ${testMetadata.patronCert}`, margin + 25, yPos + 3);
      }

      yPos = doc.lastAutoTable.finalY + 6;

      // Helper to draw a chart and test data
      const drawTestRow = (test, y) => {
        const chartWidth = 135; 
        const chartHeight = 40;
        const marginBox = margin;

        // Draw border for the entire test section
        doc.setDrawColor(240);
        doc.setLineWidth(0.1);
        doc.rect(marginBox, y, 190, 75);
        
        const currentSP = testMetadata.type === 'VPV' ? (test.index === 1 ? parseFloat(testMetadata.setPressure || 0) : parseFloat(testMetadata.setPressureVac || 0)) : parseFloat(testMetadata.setPressure || 0);
        
        const pData = test.chartData || [];
        if (pData.length > 2) {
          const pressures = pData.map(d => parseFloat(d.pressure));
          const minP = Math.min(0, ...pressures);
          const maxP = Math.max(currentSP * 1.2, ...pressures, 1);
          const range = maxP - minP || 1;

          // Draw Grid
          doc.setDrawColor(245);
          const numTicks = 4;
          for (let i = 0; i <= numTicks; i++) {
            const tickVal = minP + (range * (i / numTicks));
            const ty = y + 10 + chartHeight - (i / numTicks) * chartHeight;
            doc.line(margin + 12, ty, margin + 12 + chartWidth, ty);
            doc.setFontSize(5);
            doc.setTextColor(150);
            doc.text(tickVal.toFixed(1), margin + 2, ty + 1);
          }

          // Draw Curve
          doc.setDrawColor(testMetadata.type === 'PSV' ? '#d35400' : '#2980b9');
          doc.setLineWidth(0.5);
          for (let i = 0; i < pData.length - 1; i++) {
            const x1 = margin + 12 + (i / pData.length) * chartWidth;
            const y1 = y + 10 + chartHeight - ((pressures[i] - minP) / range) * chartHeight;
            const x2 = margin + 12 + ((i + 1) / pData.length) * chartWidth;
            const y2 = y + 10 + chartHeight - ((pressures[i+1] - minP) / range) * chartHeight;
            doc.line(x1, y1, x2, y2);
          }

          // Set Point Reference
          const ly = y + 10 + chartHeight - ((currentSP - minP) / range) * chartHeight;
          if (ly >= y + 10 && ly <= y + 10 + chartHeight) {
            doc.setDrawColor(200, 0, 0);
            doc.setLineDashPattern([1, 1], 0);
            doc.line(margin + 12, ly, margin + 12 + chartWidth, ly);
            doc.setLineDashPattern([], 0);
          }

          // X-Axis (Time Labels)
          doc.setFontSize(5);
          doc.setTextColor(150);
          doc.setDrawColor(245);
          const numXTicks = 5;
          for (let i = 0; i <= numXTicks; i++) {
            const tx = margin + 12 + (i / numXTicks) * chartWidth;
            doc.line(tx, y + 10, tx, y + 10 + chartHeight);
            const pIdx = Math.floor((i / numXTicks) * (pData.length - 1));
            const timeLabel = pData[pIdx] ? pData[pIdx].elapsed : "0.0";
            doc.text(timeLabel + "s", tx - 2, y + 10 + chartHeight + 4);
          }
          doc.text("Tiempo (Segundos)", margin + 12 + chartWidth / 2, y + 10 + chartHeight + 11, { align: 'center' });
        }

        // Title
        doc.setFontSize(8);
        doc.setTextColor(20, 25, 45);
        doc.setFont('helvetica', 'bold');
        const title = testMetadata.type === 'VPV' ? (test.index === 1 ? 'FASE PRESIÓN' : 'FASE VACÍO') : `PRUEBA No. ${test.index}`;
        doc.text(title, margin + 2, y + 6);

        // SIDE STATS PANEL
        const statsX = margin + 155;
        let statsY = y + 15;
        doc.setFontSize(7);
        doc.text("RESULTADOS", statsX, statsY);
        doc.setDrawColor(0, 242, 255);
        doc.line(statsX, statsY + 1, statsX + 30, statsY + 1);
        
        statsY += 6;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.text(`Apertura:`, statsX, statsY);
        doc.setFont('helvetica', 'bold');
        doc.text(`${test.opening} ${testMetadata.unit}`, statsX, statsY + 3);
        
        statsY += 9;
        doc.setFont('helvetica', 'normal');
        doc.text(`Cierre:`, statsX, statsY);
        doc.setFont('helvetica', 'bold');
        doc.text(`${test.closing} ${testMetadata.unit}`, statsX, statsY + 3);
        
        if (testMetadata.type === 'PSV') {
          statsY += 9;
          doc.setFont('helvetica', 'normal');
          doc.text(`Blowdown:`, statsX, statsY);
          doc.setFont('helvetica', 'bold');
          doc.text(`${test.blowdown}%`, statsX, statsY + 3);
        }

        statsY += 9;
        doc.setFont('helvetica', 'normal');
        doc.text(`Estado:`, statsX, statsY);
        doc.setFont('helvetica', 'bold');
        if (test.status === 'Aceptada') {
          doc.setTextColor(39, 174, 96);
        } else {
          doc.setTextColor(192, 57, 43);
        }
        doc.text(test.status.toUpperCase(), statsX, statsY + 3);
        doc.setTextColor(0);

        // OBSERVATIONS
        const obsY = y + chartHeight + 22;
        doc.setFontSize(7);
        doc.setFont('helvetica', 'bold');
        doc.text("OBSERVACIONES TÉCNICAS:", margin + 2, obsY);
        doc.setFont('helvetica', 'normal');
        const splitObs = doc.splitTextToSize(test.comment || "Sin observaciones registradas.", 140);
        doc.text(splitObs, margin + 40, obsY);
      };

      completedTests.forEach((test, idx) => {
        drawTestRow(test, yPos + (idx * 78));
      });

    // Final Footer / Signatures - Moved to the very bottom
    yPos = 280;
    doc.setDrawColor(0);
    doc.setLineWidth(0.2);
    doc.line(30, yPos, 90, yPos);
    doc.line(120, yPos, 180, yPos);
    doc.setFontSize(8);
    doc.setTextColor(0);
    doc.text("REALIZÓ (FIRMA)", 60, yPos + 5, { align: 'center' });
    doc.text("REVISÓ", 150, yPos + 5, { align: 'center' });

    // Use the exact naming format from previous successful runs
    const fileName = `Certificado_DSSP_${testMetadata.tag || testMetadata.serial || 'SIN_TAG'}.pdf`
      .replace(/\s+/g, '_')
      .replace(/[\/\\?%*:|"<>]/g, '-');

    doc.setProperties({
      title: fileName,
      subject: 'Certificado de Calibración',
      author: 'DS Servicios Petroleros'
    });

    // Send PDF to server — server will respond with proper Content-Disposition header
    // This guarantees Chrome uses the correct filename (no UUID)
    console.log('Enviando certificado al servidor:', fileName);
    const pdfBase64 = doc.output('datauristring').split(',')[1];
    const saveRes = await fetch('/api/pdf/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pdfBase64, fileName })
    });
    const saveData = await saveRes.json();
    if (saveData.success) {
      // Force download using a hidden link to the direct backend URL
      // This bypasses any proxy issues and ensures the filename is preserved in the Downloads folder
      const link = document.createElement('a');
      link.href = `http://localhost:3001/api/test/download/${saveData.fileName}`;
      link.download = saveData.fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } else {
      alert('Error al guardar el PDF: ' + (saveData.error || 'Error desconocido'));
    }
    
    } catch (error) {
      console.error('Error generating PDF:', error);
      alert('Error al generar el PDF. Verifique los datos e intente de nuevo.');
    }
  };

  const exportFinalReport = async () => {
    if (completedTests.length === 0) return alert('No hay pruebas completadas');
    await generatePDFReport();
  };


  // Vistas ...
  if (appState === 'setup') {
    return (
      <div className="fullscreen-center">
        {showSensorConfig && (
          <div className="modal-overlay">
            <div className="card modal-content" style={{ width: '500px', maxWidth: '95vw', textAlign: 'left' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', borderBottom: '1px solid #2a2e4a', paddingBottom: '1rem' }}>
                <h3 style={{ margin: 0, color: '#00f2ff', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <GaugeIcon size={20} /> CONFIGURACIÓN DE TRANSMISORES
                </h3>
                <button onClick={() => setShowSensorConfig(false)} style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
                  <XCircle size={24} />
                </button>
              </div>
              
              <div style={{ marginBottom: '1.5rem' }}>
                <strong style={{ color: '#fff', fontSize: '0.85rem' }}>CANAL 0 - VPV PRESIÓN</strong>
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                   <input type="number" placeholder="LRV" value={hardwareConfig.vpvPres.min} onChange={e => setHardwareConfig(p => ({...p, vpvPres: {...p.vpvPres, min: e.target.value}}))} style={{ width: '30%', padding: '0.5rem', borderRadius: '4px', border: '1px solid #2a2e4a', background: '#121629', color: '#fff' }} />
                   <input type="number" placeholder="URV" value={hardwareConfig.vpvPres.max} onChange={e => setHardwareConfig(p => ({...p, vpvPres: {...p.vpvPres, max: e.target.value}}))} style={{ width: '30%', padding: '0.5rem', borderRadius: '4px', border: '1px solid #2a2e4a', background: '#121629', color: '#fff' }} />
                   <select value={hardwareConfig.vpvPres.unit} onChange={e => setHardwareConfig(p => ({...p, vpvPres: {...p.vpvPres, unit: e.target.value}}))} style={{ flex: 1, padding: '0.5rem', borderRadius: '4px', border: '1px solid #2a2e4a', background: '#121629', color: '#fff' }}>
                     <option value="inH2O">inH2O</option><option value="oz/in2">oz/in2</option>
                   </select>
                </div>
              </div>
              
              <div style={{ marginBottom: '1.5rem' }}>
                <strong style={{ color: '#fff', fontSize: '0.85rem' }}>CANAL 1 - VPV VACÍO</strong>
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                   <input type="number" placeholder="LRV" value={hardwareConfig.vpvVac.min} onChange={e => setHardwareConfig(p => ({...p, vpvVac: {...p.vpvVac, min: e.target.value}}))} style={{ width: '30%', padding: '0.5rem', borderRadius: '4px', border: '1px solid #2a2e4a', background: '#121629', color: '#fff' }} />
                   <input type="number" placeholder="URV" value={hardwareConfig.vpvVac.max} onChange={e => setHardwareConfig(p => ({...p, vpvVac: {...p.vpvVac, max: e.target.value}}))} style={{ width: '30%', padding: '0.5rem', borderRadius: '4px', border: '1px solid #2a2e4a', background: '#121629', color: '#fff' }} />
                   <select value={hardwareConfig.vpvVac.unit} onChange={e => setHardwareConfig(p => ({...p, vpvVac: {...p.vpvVac, unit: e.target.value}}))} style={{ flex: 1, padding: '0.5rem', borderRadius: '4px', border: '1px solid #2a2e4a', background: '#121629', color: '#fff' }}>
                     <option value="bar">bar</option><option value="inH2O">inH2O</option>
                   </select>
                </div>
              </div>

              <div style={{ marginBottom: '1.5rem' }}>
                <strong style={{ color: '#fff', fontSize: '0.85rem' }}>CANAL 2 - PSV PRESIÓN</strong>
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                   <input type="number" placeholder="LRV" value={hardwareConfig.psv.min} onChange={e => setHardwareConfig(p => ({...p, psv: {...p.psv, min: e.target.value}}))} style={{ width: '30%', padding: '0.5rem', borderRadius: '4px', border: '1px solid #2a2e4a', background: '#121629', color: '#fff' }} />
                   <input type="number" placeholder="URV" value={hardwareConfig.psv.max} onChange={e => setHardwareConfig(p => ({...p, psv: {...p.psv, max: e.target.value}}))} style={{ width: '30%', padding: '0.5rem', borderRadius: '4px', border: '1px solid #2a2e4a', background: '#121629', color: '#fff' }} />
                   <select value={hardwareConfig.psv.unit} onChange={e => setHardwareConfig(p => ({...p, psv: {...p.psv, unit: e.target.value}}))} style={{ flex: 1, padding: '0.5rem', borderRadius: '4px', border: '1px solid #2a2e4a', background: '#121629', color: '#fff' }}>
                     <option value="psi">PSI</option><option value="kg/cm2">KG/cm2</option>
                   </select>
                </div>
              </div>
              
              <button className="btn btn-primary" style={{ width: '100%', marginTop: '0.5rem' }} onClick={() => setShowSensorConfig(false)}>GUARDAR Y CERRAR</button>
            </div>
          </div>
        )}
        
        <div className="card setup-card">
          <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
            <Monitor size={48} color="#00f2ff" style={{ marginBottom: '1rem' }} />
            <div style={{ fontSize: '0.8rem', letterSpacing: '3px', color: '#94a3b8', marginBottom: '0.5rem' }}>DS SERVICIOS PETROLEROS</div>
            <h1 style={{ fontSize: '2.2rem', fontWeight: '800', lineHeight: '1.1', color: '#fff', marginBottom: '1rem' }}>
              SISTEMA DE CALIBRACIÓN <br/>
              <span style={{ color: '#00f2ff', textShadow: '0 0 20px rgba(0, 242, 255, 0.5)' }}>PROFESIONAL</span>
            </h1>
            <div style={{ height: '2px', width: '50px', background: '#00f2ff', margin: '1rem auto' }}></div>
            <p style={{ color: '#94a3b8', fontSize: '0.9rem', fontWeight: '500', letterSpacing: '1px' }}>POR: Ing. Alfredo Netro</p>
          </div>
          <div className="input-group">
            <label>Puerto de Comunicación</label>
            <select value={config.port} onChange={e => setConfig({...config, port: e.target.value})}>
              <option value="">Detectando...</option>
              {ports.map(p => <option key={p.path} value={p.path}>{p.path}</option>)}
            </select>
          </div>
          <button className="btn btn-primary" style={{ width: '100%', marginTop: '1rem' }} onClick={() => handleConnect(false)}>INICIAR HARDWARE</button>
          <button className="btn btn-outline" style={{ width: '100%', marginTop: '0.5rem', borderColor: '#ff8c00', color: '#ff8c00' }} onClick={() => handleConnect(true)}>MODO SIMULACIÓN</button>
          
          <div style={{ borderTop: '1px solid #2a2e4a', marginTop: '1.5rem', paddingTop: '1.5rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
            <button className="btn btn-outline" style={{ color: '#94a3b8', borderColor: '#2a2e4a', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }} onClick={() => setShowSensorConfig(true)}>
              <GaugeIcon size={16} /> TRANSMISORES
            </button>
            <button className="btn btn-outline" style={{ color: '#00f2ff', borderColor: '#00f2ff', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }} onClick={() => {
              setAppState('comparison');
              setComparisonData([]);
              testStartTimeRef.current = Date.now();
              fetch('/api/test/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...config, type: 'COMPARISON', channel: 0 })
              });
              setIsPolling(true);
              isPollingRef.current = true;
            }}>
              <Activity size={16} /> COMPARAR
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (appState === 'comparison') {
    return (
      <div className="vasesa-app">
        <aside className="vasesa-sidebar">
          <div className="logo-container">
            <h2 style={{ margin: '0', color: '#fff' }}>DSSP</h2>
            <div style={{ fontSize: '0.6rem', color: '#00f2ff', marginTop: '4px', fontWeight: 'bold' }}>MODO COMPARACIÓN</div>
          </div>
          <div className="action-buttons">
            <button className="v-btn stop" onClick={() => {
              setAppState('setup');
              fetch('/api/test/stop', { method: 'POST' });
              setIsPolling(false);
              isPollingRef.current = false;
            }}>
              <ArrowLeft size={18} /> SALIR
            </button>
          </div>
        </aside>

        <main className="vasesa-main">
          <header className="vasesa-header">
             <div className="header-tags">
                <span>COMPARACIÓN DE TRANSMISORES (CH0 vs CH1)</span>
             </div>
             <div className="status-badge"><span className={`dot active`}></span> MONITOREO ACTIVO</div>
          </header>

          <div className="vasesa-grid">
            <div className="chart-section card">
              <Line 
                data={{
                  labels: comparisonData.map(d => d.elapsed + "s"),
                  datasets: [
                    { label: 'CH0 (Presión)', data: comparisonData.map(d => d.p0), borderColor: '#00f2ff', backgroundColor: 'transparent', tension: 0.1, borderWidth: 2, pointRadius: 0 },
                    { label: 'CH1 (Vacío)', data: comparisonData.map(d => d.p1), borderColor: '#ff8c00', backgroundColor: 'transparent', tension: 0.1, borderWidth: 2, pointRadius: 0 }
                  ]
                }}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  scales: {
                    y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: 'rgba(255,255,255,0.4)' } },
                    x: { display: false }
                  },
                  plugins: { legend: { display: true, labels: { color: '#fff' } } },
                  animation: false
                }}
              />
            </div>

            <div className="data-section">
              <div className="aether-card">
                <div style={{ transform: 'scale(0.8)', transformOrigin: 'top center', marginBottom: '-2rem' }}>
                  <AnalogGauge value={(comparisonData[comparisonData.length-1]?.p0 || 0).toFixed(2)} max={30} unit="inH2O" color="#00f2ff" />
                </div>
                <div className="aether-label">CH0: PRESIÓN (-10 a 30)</div>
                <div className="aether-value-box">
                  <div className="aether-value">{(comparisonData[comparisonData.length-1]?.p0 || 0).toFixed(2)} <span className="aether-unit">inH2O</span></div>
                </div>
              </div>

              <div className="aether-card">
                <div style={{ transform: 'scale(0.8)', transformOrigin: 'top center', marginBottom: '-2rem' }}>
                  <AnalogGauge value={(comparisonData[comparisonData.length-1]?.p1 || 0).toFixed(2)} max={30} unit="inH2O" color="#ff8c00" />
                </div>
                <div className="aether-label">CH1: VACÍO (REF. inH2O)</div>
                <div className="aether-value-box orange">
                  <div className="aether-value">{(comparisonData[comparisonData.length-1]?.p1 || 0).toFixed(2)} <span className="aether-unit">inH2O</span></div>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (appState === 'wizard') {
    return (
      <div className="fullscreen-center" style={{ padding: '2rem' }}>
        <div className="card wizard-card" style={{ width: '100%', maxWidth: '1000px', maxHeight: '95vh', overflowY: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1.5rem', gap: '1rem' }}>
            <button onClick={() => setAppState('setup')} style={{ background: 'transparent', color: '#00f2ff', cursor: 'pointer', padding: '0.5rem', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', border: '1px solid rgba(0, 242, 255, 0.3)', transition: 'all 0.2s' }} onMouseOver={e => e.currentTarget.style.background='rgba(0, 242, 255, 0.1)'} onMouseOut={e => e.currentTarget.style.background='transparent'}>
               <ArrowLeft size={20} />
            </button>
            <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <ClipboardCheck size={24} color="#00f2ff" /> DATOS DEL EQUIPO
            </h2>
          </div>
          
          <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', gap: '2rem', marginTop: '1rem' }}>
            {/* Left Side: Equipment Selection Box */}
            <div style={{ background: 'rgba(255,255,255,0.03)', padding: '1.5rem', borderRadius: '12px', border: '1px solid rgba(0, 242, 255, 0.1)', height: 'fit-content' }}>
              <label style={{ color: '#00f2ff', fontWeight: 'bold', fontSize: '0.75rem', letterSpacing: '1px', marginBottom: '1.5rem', display: 'block', textAlign: 'center' }}>EQUIPO A CALIBRAR</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <button className={`btn ${testMetadata.type === 'PSV' ? 'btn-primary' : 'btn-outline'}`} style={{ width: '100%', height: '50px' }} onClick={() => setTestMetadata({...testMetadata, type: 'PSV', size: VALVE_SIZES_PSV[0], model: '56HBA4-BDF-SO', unit: hardwareConfig.psv.unit, orifice: 'H', norma: 'ASME Secc. VIII', medio: 'Nitrógeno'})}>PSV</button>
                <button className={`btn ${testMetadata.type === 'VPV' ? 'btn-primary' : 'btn-outline'}`} style={{ width: '100%', height: '50px' }} onClick={() => setTestMetadata({...testMetadata, type: 'VPV', size: VALVE_SIZES_VPV[0], model: 'PRV-VACUUM-MODEL', unit: hardwareConfig.vpvPres.unit, orifice: 'N/A', norma: 'API 2000', medio: 'Aire', patronMarca: 'ENDRESS+HAUSER', patronRango: '0 - 100 in H2O', patronSerial: 'P2100050 57080413', patronCert: 'FSPR-CCPT-06012/26', patronVence: '2027-03-09', manometro: 'ENDRESS+HAUSER P2100050'})}>VPV</button>
                <button className={`btn ${testMetadata.type === 'MANOMETRO' ? 'btn-primary' : 'btn-outline'}`} style={{ width: '100%', height: '50px' }} onClick={() => setTestMetadata({...testMetadata, type: 'MANOMETRO', size: 'N/A', model: 'MANÓMETRO', unit: hardwareConfig.psv.unit, orifice: 'N/A', norma: 'N/A', medio: 'N/A', rangeMin: '0', rangeMax: '1000', calibrationPoints: '5'})}>MANÓMETRO</button>
                <button className={`btn ${testMetadata.type === 'MANOGRAFO' ? 'btn-primary' : 'btn-outline'}`} style={{ width: '100%', height: '50px' }} onClick={() => setTestMetadata({...testMetadata, type: 'MANOGRAFO', size: 'N/A', model: 'MANÓGRAFO', unit: hardwareConfig.psv.unit, orifice: 'N/A', norma: 'N/A', medio: 'N/A', rangeMin: '0', rangeMax: '1000', calibrationPoints: '5'})}>MANÓGRAFO</button>
              </div>
            </div>

            {/* Right Side: Data Fields */}
            <div className="wizard-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1.25rem' }}>
              <div className="input-group">
                <label style={{ color: '#00f2ff' }}>TAG</label>
                <input type="text" value={testMetadata.tag} onChange={e => setTestMetadata({...testMetadata, tag: e.target.value})} />
              </div>
              <div className="input-group">
                <label style={{ color: '#00f2ff' }}>No. Serie</label>
                <input type="text" value={testMetadata.serial} onChange={e => setTestMetadata({...testMetadata, serial: e.target.value})} />
              </div>
              <div className="input-group">
                <label>Modelo</label>
                <input type="text" value={testMetadata.model} onChange={e => setTestMetadata({...testMetadata, model: e.target.value})} />
              </div>
              <div className="input-group">
                <label>Fecha de Calibración</label>
                <input type="date" value={testMetadata.date} onChange={e => setTestMetadata({...testMetadata, date: e.target.value})} />
              </div>

              {(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS' || testMetadata.type === 'VPV') ? (
                <>
                  <div className="input-group">
                    <label>Instalación</label>
                    <input type="text" value={testMetadata.instalacion} onChange={e => setTestMetadata({...testMetadata, instalacion: e.target.value})} />
                  </div>
                  <div className="input-group">
                    <label>Orden de Trabajo</label>
                    <input type="text" value={testMetadata.ot} onChange={e => setTestMetadata({...testMetadata, ot: e.target.value})} />
                  </div>
                  <div className="input-group">
                    <label>Ubicación</label>
                    <input type="text" value={testMetadata.ubicacion} onChange={e => setTestMetadata({...testMetadata, ubicacion: e.target.value})} />
                  </div>
                  <div className="input-group">
                    <label>Marca Equipo</label>
                    <input type="text" value={testMetadata.marca} onChange={e => setTestMetadata({...testMetadata, marca: e.target.value})} />
                  </div>

                  {testMetadata.type === 'VPV' && (
                    <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.25rem', marginTop: '0.5rem', background: 'rgba(255,255,255,0.02)', padding: '1rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
                      <div className="input-group">
                        <label>Set Point PRESIÓN</label>
                        <input type="number" value={testMetadata.setPressure} onChange={e => setTestMetadata({...testMetadata, setPressure: e.target.value})} />
                      </div>
                      <div className="input-group">
                        <label>Set Point VACÍO</label>
                        <input type="number" value={testMetadata.setPressureVac} onChange={e => setTestMetadata({...testMetadata, setPressureVac: e.target.value})} />
                      </div>
                      <div className="input-group">
                        <label>Variable / Unidad</label>
                        <select value={testMetadata.unit} onChange={e => setTestMetadata({...testMetadata, unit: e.target.value})}>
                          {(testMetadata.type === 'VPV' ? sensorConfig.VPV[0] : sensorConfig.PSV).units.map(u => <option key={u} value={u}>{u}</option>)}
                        </select>
                      </div>
                    </div>
                  )}
                  
                  {testMetadata.type !== 'VPV' && (
                    <>
                      <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.25rem', marginTop: '0.5rem', background: 'rgba(255,255,255,0.02)', padding: '1rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
                        <div className="input-group">
                          <label>Rango Bajo ({testMetadata.unit})</label>
                          <input type="number" value={testMetadata.rangeMin} onChange={e => setTestMetadata({...testMetadata, rangeMin: e.target.value})} />
                        </div>
                        <div className="input-group">
                          <label>Rango Alto ({testMetadata.unit})</label>
                          <input type="number" value={testMetadata.rangeMax} onChange={e => setTestMetadata({...testMetadata, rangeMax: e.target.value})} />
                        </div>
                        <div className="input-group">
                          <label>Variable / Unidad</label>
                          <select value={testMetadata.unit} onChange={e => setTestMetadata({...testMetadata, unit: e.target.value})}>
                            {(testMetadata.type === 'VPV' ? sensorConfig.VPV[0] : sensorConfig.PSV).units.map(u => <option key={u} value={u}>{u}</option>)}
                          </select>
                        </div>
                      </div>
                      <div className="input-group" style={{ gridColumn: '1 / -1', marginTop: '0.5rem' }}>
                        <label>Puntos de Calibración</label>
                        <select value={testMetadata.calibrationPoints} onChange={e => setTestMetadata({...testMetadata, calibrationPoints: e.target.value})} style={{ width: '100%' }}>
                          <option value="5">5 Puntos (0, 25, 50, 75, 100%)</option>
                          <option value="3">3 Puntos (0, 50, 100%)</option>
                          <option value="9">9 Puntos</option>
                        </select>
                      </div>

                      {testMetadata.type === 'MANOMETRO' && (
                        <div className="input-group" style={{ gridColumn: '1 / -1', marginTop: '0.5rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', background: 'rgba(0,242,255,0.03)', padding: '1rem', borderRadius: '8px', border: '1px solid rgba(0, 242, 255, 0.1)' }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.8rem', color: '#fff' }}>
                            <input type="checkbox" checked={testMetadata.fluidIn} onChange={e => setTestMetadata({...testMetadata, fluidIn: e.target.checked})} />
                            Con fluido en el interior
                          </label>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.8rem', color: '#fff' }}>
                            <input type="checkbox" checked={testMetadata.shockAbs} onChange={e => setTestMetadata({...testMetadata, shockAbs: e.target.checked})} />
                            Con amortiguador
                          </label>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.8rem', color: '#fff' }}>
                            <input type="checkbox" checked={testMetadata.zeroStop} onChange={e => setTestMetadata({...testMetadata, zeroStop: e.target.checked})} />
                            Con tope en cero
                          </label>
                        </div>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  {testMetadata.type === 'PSV' && (
                    <>
                      <div className="input-group">
                        <label>Orificio</label>
                        <input type="text" value={testMetadata.orifice} onChange={e => setTestMetadata({...testMetadata, orifice: e.target.value})} />
                      </div>
                      <div className="input-group">
                        <label><Monitor size={14} style={{ marginRight: '4px' }} /> Tamaño</label>
                        <select value={testMetadata.size} onChange={e => setTestMetadata({...testMetadata, size: e.target.value})}>
                          {VALVE_SIZES_PSV.map(s => <option key={s} value={s}>{s}</option>)}
                        </select>
                      </div>
                      <div className="input-group">
                        <label>Norma</label>
                        <input type="text" value={testMetadata.norma} onChange={e => setTestMetadata({...testMetadata, norma: e.target.value})} />
                      </div>
                      <div className="input-group">
                        <label>Medio</label>
                        <input type="text" value={testMetadata.medio} onChange={e => setTestMetadata({...testMetadata, medio: e.target.value})} />
                      </div>
                      <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem', marginTop: '0.5rem', background: 'rgba(255,255,255,0.02)', padding: '1rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
                        <div className="input-group">
                          <label>Set Point</label>
                          <input type="number" value={testMetadata.setPressure} onChange={e => setTestMetadata({...testMetadata, setPressure: e.target.value})} />
                        </div>
                        <div className="input-group">
                          <label>Variable / Unidad</label>
                          <select value={testMetadata.unit} onChange={e => setTestMetadata({...testMetadata, unit: e.target.value})}>
                            {sensorConfig.PSV.units.map(u => <option key={u} value={u}>{u}</option>)}
                          </select>
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}

              {/* Shared Patron Section - Visible for ALL types */}
              <div className="input-group" style={{ gridColumn: '1 / -1', marginTop: '1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <label style={{ color: '#00f2ff', fontWeight: 'bold', fontSize: '0.75rem', letterSpacing: '2px', margin: 0 }}>DATOS DEL EQUIPO PATRÓN</label>
                  <select 
                    style={{ background: 'rgba(0,242,255,0.1)', color: '#00f2ff', border: '1px solid rgba(0,242,255,0.3)', borderRadius: '4px', padding: '2px 8px', fontSize: '0.7rem', cursor: 'pointer' }}
                    onChange={e => {
                      const p = PATRON_LIBRARY.find(x => x.id === e.target.value);
                      if (p) {
                        setTestMetadata({
                          ...testMetadata, 
                          patronMarca: p.marca, 
                          patronRango: p.rango, 
                          patronSerial: p.serial, 
                          patronCert: p.cert, 
                          patronVence: p.vence,
                          manometro: p.id === 'custom' ? '' : `${p.marca} ${p.serial.split(' ')[0]}`
                        });
                      }
                    }}
                  >
                    <option value="">Seleccionar Instrumento...</option>
                    {PATRON_LIBRARY.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem', background: 'rgba(255,255,255,0.02)', padding: '1.25rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
                  <div className="input-group"><label>Marca</label><input type="text" value={testMetadata.patronMarca} onChange={e => setTestMetadata({...testMetadata, patronMarca: e.target.value})} /></div>
                  <div className="input-group"><label>Rango</label><input type="text" value={testMetadata.patronRango} onChange={e => setTestMetadata({...testMetadata, patronRango: e.target.value})} /></div>
                  <div className="input-group"><label>Serie</label><input type="text" value={testMetadata.patronSerial} onChange={e => setTestMetadata({...testMetadata, patronSerial: e.target.value})} /></div>
                  <div className="input-group"><label>Certificado</label><input type="text" value={testMetadata.patronCert} onChange={e => setTestMetadata({...testMetadata, patronCert: e.target.value})} /></div>
                  <div className="input-group"><label>Vigencia</label><input type="date" value={testMetadata.patronVence} onChange={e => setTestMetadata({...testMetadata, patronVence: e.target.value})} /></div>
                </div>
              </div>
          </div>
        </div>
        
          <button className="btn btn-primary" style={{ width: '100%', marginTop: '2rem', height: '60px', fontSize: '1.2rem' }} onClick={startTest}>
            {(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') ? 'INICIAR CICLO DE CALIBRACIÓN' : 'INICIAR CICLO DE PRUEBAS'} <ArrowRight size={20} />
          </button>
        </div>
      </div>
    );
  }

  const upperTol = parseFloat(testMetadata.setPressure) * 1.03;
  const lowerTol = parseFloat(testMetadata.setPressure) * 0.97;

  let dynamicAnnotations = {};
  if (testMetadata.type === 'PSV') {
    dynamicAnnotations = {
      setPoint: { type: 'line', yMin: parseFloat(testMetadata.setPressure), yMax: parseFloat(testMetadata.setPressure), borderColor: 'rgba(255,255,255,0.4)', borderDash: [5,5], label: { content: 'Set Point', display: true, position: 'start' } },
      upperTol: { type: 'line', yMin: upperTol, yMax: upperTol, borderColor: 'rgba(255, 0, 0, 0.4)', borderDash: [2,2], label: { content: '+3%', display: true, position: 'end', backgroundColor: 'rgba(255,0,0,0.2)' } },
      lowerTol: { type: 'line', yMin: lowerTol, yMax: lowerTol, borderColor: 'rgba(255, 0, 0, 0.4)', borderDash: [2,2], label: { content: '-3%', display: true, position: 'end', backgroundColor: 'rgba(255,0,0,0.2)' } }
    };

    if (isReviewing && testResult.closingPressure) {
      dynamicAnnotations.closingPoint = {
        type: 'line',
        yMin: parseFloat(testResult.closingPressure),
        yMax: parseFloat(testResult.closingPressure),
        borderColor: '#00f2ff',
        borderWidth: 2,
        label: {
          content: `Selección Cierre: ${testResult.closingPressure} ${testMetadata.unit}`,
          display: true,
          position: 'end',
          backgroundColor: 'rgba(0, 242, 255, 0.8)',
          color: '#000'
        }
      };
    }
  } else if (testMetadata.type === 'VPV') {
    const vpvSetPoint = currentTestIndex === 1 ? parseFloat(testMetadata.setPressure) : parseFloat(testMetadata.setPressureVac);
    dynamicAnnotations = {
      setPoint: { type: 'line', yMin: vpvSetPoint, yMax: vpvSetPoint, borderColor: 'rgba(0,242,255,0.5)', borderDash: [5,5], label: { content: `Set Point: ${vpvSetPoint} ${testMetadata.unit}`, display: true, position: 'start', backgroundColor: 'rgba(0,242,255,0.2)', color: '#00f2ff' } }
    };

    if (isReviewing && testResult.closingPressure) {
      dynamicAnnotations.closingPoint = {
        type: 'line',
        yMin: parseFloat(testResult.closingPressure),
        yMax: parseFloat(testResult.closingPressure),
        borderColor: '#00f2ff',
        borderWidth: 2,
        label: {
          content: `Cierre: ${testResult.closingPressure} ${testMetadata.unit}`,
          display: true,
          position: 'end',
          backgroundColor: 'rgba(0, 242, 255, 0.8)',
          color: '#000'
        }
      };
    }
  } else if ((testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') && expectedPercentages.length > 0) {
    const range = parseFloat(testMetadata.rangeMax) - parseFloat(testMetadata.rangeMin);
    const expectedPressure = parseFloat(testMetadata.rangeMin) + (range * (expectedPercentages[Math.min(currentCalPointIndex, expectedPercentages.length - 1)] / 100));
    dynamicAnnotations = {
      targetPoint: { type: 'line', yMin: expectedPressure, yMax: expectedPressure, borderColor: 'rgba(255,140,0,0.6)', borderDash: [5,5], label: { content: `Objetivo: ${expectedPressure.toFixed(1)} ${testMetadata.unit}`, display: true, position: 'start', backgroundColor: 'rgba(255,140,0,0.3)', color: '#fff' } }
    };
  }

  return (
    <div className="vasesa-app">
      {/* Diálogo de Resultado de Prueba */}
      {showResultDialog && (
        <div className="modal-overlay">
          <div className="card modal-content">
            <h3>RESULTADO DE PRUEBA {(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') ? 'DE CALIBRACIÓN' : currentTestIndex}</h3>
             {(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') ? (
                <div style={{ maxHeight: '150px', overflowY: 'auto', marginBottom: '1rem', background: '#121629', padding: '0.5rem', borderRadius: '4px' }}>
                  <table style={{ width: '100%', fontSize: '0.8rem', textAlign: 'center', color: '#fff' }}>
                    <thead><tr><th>PUNTO</th><th>ESPERADO</th><th>LEÍDO</th></tr></thead>
                    <tbody>
                      {calibrationData.map((pt, i) => (
                        <tr key={i} style={{ borderBottom: '1px solid #2a2e4a' }}>
                          <td>{pt.expectedPercent}%</td>
                          <td>{pt.expectedPressure.toFixed(2)} {testMetadata.unit}</td>
                          <td style={{ color: '#00f2ff', fontWeight: 'bold' }}>{pt.actualPressure} {testMetadata.unit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
             ) : (
                <div className="stat-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                   <div className="stat-box-small">
                     <label>P. APERTURA: </label>
                     <strong>{peaks.opening} {testMetadata.unit}</strong>
                   </div>
                   <div className="stat-box-small">
                     <label>P. CIERRE: </label>
                     <input 
                       type="number" 
                       className="v-input-dark"
                       value={testResult.closingPressure} 
                       onChange={e => setTestResult({...testResult, closingPressure: e.target.value})}
                       placeholder="0.0"
                     />
                   </div>
                </div>
             )}
             {(testMetadata.type !== 'MANOMETRO' && testMetadata.type !== 'MANOGRAFO' && testMetadata.type !== 'OTROS') && (
                <div className="stat-row" style={{ marginBottom: '1rem', textAlign: 'center' }}>
                   <span>BLOWDOWN: <strong>{peaks.opening > 0 ? (((parseFloat(peaks.opening) - parseFloat(testResult.closingPressure)) / parseFloat(peaks.opening)) * 100).toFixed(2) : 0}%</strong></span>
                </div>
             )}
             {(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') && (
               <div className="input-group" style={{ marginBottom: '1rem' }}>
                 <label style={{ color: '#00f2ff', fontSize: '0.75rem' }}>TIPO DE ERROR DETECTADO (INICIAL)</label>
                 <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                   {["Error de cero", "Error de angularidad", "Error de rango", "Ninguno"].map(err => (
                     <button 
                       key={err}
                       className={`btn-small ${testResult.instErrorType === err ? 'active' : ''}`}
                       style={{ 
                         padding: '6px 12px', fontSize: '0.7rem', border: '1px solid #2a2e4a', 
                         background: testResult.instErrorType === err ? '#00f2ff' : 'transparent',
                         color: testResult.instErrorType === err ? '#000' : '#fff'
                       }}
                       onClick={() => setTestResult({...testResult, instErrorType: err})}
                     >
                       {err.toUpperCase()}
                     </button>
                   ))}
                 </div>
               </div>
             )}

             <div className="input-group">
               <label>Estado de la Prueba</label>
               <div style={{ display: 'flex', gap: '1rem' }}>
                 <button className={`btn ${testResult.status === 'Aceptada' ? 'btn-success' : 'btn-outline'}`} onClick={() => setTestResult({...testResult, status: 'Aceptada'})}>ACEPTADA</button>
                 <button className={`btn ${testResult.status === 'Rechazada' ? 'btn-danger' : 'btn-outline'}`} onClick={() => setTestResult({...testResult, status: 'Rechazada'})}>RECHAZADA</button>
                 <button className="btn btn-outline" style={{ borderColor: '#ff8c00', color: '#ff8c00' }} onClick={repeatCurrentTest}>
                   <RefreshCcw size={14} style={{ marginRight: '6px' }} /> REPETIR PRUEBA
                 </button>
               </div>
             </div>
            <div className="input-group" style={{ marginTop: '1rem' }}>
              <label>Comentarios / Observaciones</label>
              <textarea rows="3" value={testResult.comment} onChange={e => setTestResult({...testResult, comment: e.target.value})} placeholder="Escriba aquí el motivo si fue rechazada..."></textarea>
            </div>
            <button className="btn btn-primary" style={{ width: '100%', marginTop: '1.5rem' }} onClick={saveTestResult}>
              GUARDAR Y {(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS' || currentTestIndex === (testMetadata.type === 'VPV' ? 2 : 3)) ? 'FINALIZAR' : 'SIGUIENTE PRUEBA'}
            </button>
          </div>
        </div>
      )}

      <aside className="vasesa-sidebar">
        <div className="logo-container">
          <div style={{ fontSize: '0.7rem', color: '#94a3b8', letterSpacing: '1px' }}>DS SERVICIOS</div>
          <h2 style={{ margin: '0', color: '#fff' }}>DSSP</h2>
          <div style={{ fontSize: '0.6rem', color: '#00f2ff', marginTop: '4px', fontWeight: 'bold' }}>POR: Ing. Alfredo Netro</div>
        </div>
        <div className="action-buttons">
        <div className="test-counter">
            {(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') ? `CALIBRACIÓN` : testMetadata.type === 'PSV' ? `PRUEBA ${currentTestIndex} DE 3` : `FASE ${currentTestIndex === 1 ? 'PRESIÓN' : 'VACÍO'} (VPV)`}
          </div>
          {(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') && (
            <div className="sidebar-group" style={{ padding: '0 1.5rem' }}>
              <label style={{ fontSize: '0.7rem', color: 'var(--text-dim)', textTransform: 'uppercase', marginBottom: '0.5rem', display: 'block' }}>Fase de Calibración:</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <button 
                  className={`v-btn-small ${calibrationPhase === 'INICIAL' ? 'active' : ''}`}
                  onClick={() => setCalibrationPhase('INICIAL')}
                  style={{ background: calibrationPhase === 'INICIAL' ? 'var(--accent-blue)' : 'rgba(0,0,0,0.3)', color: calibrationPhase === 'INICIAL' ? '#000' : '#fff' }}
                >
                  INICIAL
                </button>
                <button 
                  className={`v-btn-small ${calibrationPhase === 'FINAL' ? 'active' : ''}`}
                  onClick={() => setCalibrationPhase('FINAL')}
                  style={{ background: calibrationPhase === 'FINAL' ? 'var(--accent-blue)' : 'rgba(0,0,0,0.3)', color: calibrationPhase === 'FINAL' ? '#000' : '#fff' }}
                >
                  FINAL
                </button>
              </div>
            </div>
          )}

          {isPolling ? (
            (testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') ? (
              <button className="v-btn" style={{ background: '#ff8c00' }} onClick={registerCalibrationPoint}>
                <CheckCircle2 size={18} /> PUNTO AL {expectedPercentages[currentCalPointIndex]}%
              </button>
            ) : (
              <button className="v-btn stop" onClick={stopTest}><Square size={18} /> PARAR GRÁFICA</button>
            )
          ) : isReviewing ? (
            <button className="v-btn next" onClick={() => setShowResultDialog(true)} style={{ background: '#27ae60' }}>
              <Play size={18} /> REGISTRAR DATOS
            </button>
          ) : (
            <button className="v-btn start" onClick={startTest} disabled={completedTests.length === 3}><Play size={18} /> INICIAR GRÁFICA</button>
          )}
          <button className="v-btn" onClick={exportFinalReport} disabled={completedTests.length < 1}><FileText size={18} /> GENERAR REPORTE</button>
          <button className="v-btn" onClick={() => {setAppState('wizard'); setCompletedTests([]); setCurrentTestIndex(1);}}><RefreshCcw size={18} /> NUEVA {testMetadata.type}</button>
          <button className="v-btn" style={{ borderColor: 'rgba(255,255,255,0.05)', marginTop: 'auto' }} onClick={() => {setAppState('setup'); setCompletedTests([]); setCurrentTestIndex(1);}}><ArrowLeft size={18} /> VOLVER AL INICIO</button>
        </div>

        <div className="test-history">
          <label>HISTORIAL:</label>
          {completedTests.map((t, i) => (
            <div key={i} className={`history-item ${t.status.toLowerCase()}`}>
              P{t.index}: {t.opening} - {t.status === 'Aceptada' ? 'OK' : 'X'}
            </div>
          ))}
        </div>
      </aside>

      <main className="vasesa-main">
        <header className="vasesa-header">
           <div className="header-tags">
              <span>TAG: {testMetadata.tag}</span> | <span>SERIE: {testMetadata.serial}</span> | <span>FECHA: {testMetadata.date}</span>
           </div>
           <div className="status-badge"><span className={`dot ${isPolling ? 'active' : ''}`}></span> {isPolling ? 'CAPTURANDO...' : 'LISTO'}</div>
        </header>

        <div className="vasesa-grid">
          <div className="chart-section card">
            {isReviewing && (
              <div className="review-hint">
                <AlertCircle size={16} /> Seleccione el punto de cierre en la gráfica
              </div>
            )}
            <Line 
              key={currentTestIndex}
              ref={chartRef}
              onClick={(e) => {
                if (!isReviewing || !chartRef.current) return;
                const chart = chartRef.current;
                const points = chart.getElementsAtEventForMode(e.nativeEvent, 'nearest', { intersect: false }, true);
                if (points.length > 0) {
                  const dataIndex = points[0].index;
                  const selectedVal = data[dataIndex].pressure;
                  setTestResult(prev => ({ ...prev, closingPressure: selectedVal }));
                }
              }}
              data={{
              labels: data.map(d => d.elapsed + "s"),
               datasets: [
                 {
                   label: 'Presión', data: data.map(d => d.pressure),
                   borderColor: (testMetadata.type === 'VPV' ? sensorConfig.VPV[currentTestIndex-1] : sensorConfig.PSV).color, backgroundColor: `${(testMetadata.type === 'VPV' ? sensorConfig.VPV[currentTestIndex-1] : sensorConfig.PSV).color}15`,
                   fill: true, tension: 0, pointRadius: isReviewing ? 4 : 0, pointHitRadius: 25, borderWidth: 2,
                   pointBackgroundColor: '#00f2ff', pointBorderColor: '#fff'
                 },
                 {
                   label: 'Puntos de Calibración',
                   data: (testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') ? calibrationData.map(pt => {
                      const d = data[pt.dataIndex];
                      return d ? { x: d.elapsed + "s", y: parseFloat(pt.actualPressure) } : null;
                   }).filter(Boolean) : [],
                   borderColor: '#ff8c00', backgroundColor: '#ff8c00',
                   pointRadius: 6, pointStyle: 'rectRot', showLine: false
                 }
               ]
            }} options={{
               responsive: true, maintainAspectRatio: false,
               interaction: {
                 mode: 'nearest',
                 intersect: false,
               },
               plugins: { 
                 legend: { display: false },
                 annotation: { annotations: dynamicAnnotations }
                },
               scales: { 
                 y: { 
                   beginAtZero: true, 
                   max: (testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') ? parseFloat(testMetadata.rangeMax) * 1.1 : testMetadata.type === 'VPV' && currentTestIndex === 2 ? 0 : Math.max(parseFloat(testMetadata.setPressure) * 1.3, parseFloat(peaks.opening) * 1.1, 1),
                   min: testMetadata.type === 'VPV' && currentTestIndex === 2 ? Math.min(parseFloat(testMetadata.setPressureVac) * 1.5, parseFloat(peaks.opening) * 1.2, -1) : (testMetadata.type === 'VPV' && currentTestIndex === 1 ? -0.5 : undefined),
                   grid: { color: 'rgba(255,255,255,0.05)' },
                   ticks: { color: 'rgba(255,255,255,0.4)' }
                 }, 
                 x: { grid: { display: false }, ticks: { color: 'rgba(255,255,255,0.4)', maxTicksLimit: 10 } }
               },
               animation: false
            }} />
          </div>

          <div className="data-section">
            <div className="aether-card">
              <div style={{ transform: 'scale(0.85)', transformOrigin: 'top center', marginBottom: '-2rem' }}>
                <AnalogGauge 
                  value={parseFloat(currentValue.mA || 0).toFixed(2)} 
                  max={20} 
                  unit="mA" 
                  color="#00f2ff" 
                />
              </div>
              <div className="aether-label">PRESIÓN ACTUAL</div>
              <div className="aether-value-box">
                <div className="aether-value">
                  {currentValue.pressure} <span className="aether-unit">{testMetadata.unit}</span>
                </div>
              </div>
            </div>

            <div className="aether-card">
              <div style={{ transform: 'scale(0.85)', transformOrigin: 'top center', marginBottom: '-2rem' }}>
                <AnalogGauge 
                  value={(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') 
                    ? expectedPercentages[Math.min(currentCalPointIndex, expectedPercentages.length - 1)] 
                    : (peaks.opening !== 0 ? ((Math.abs(parseFloat(peaks.opening) - (testMetadata.type === 'VPV' ? (currentTestIndex === 1 ? hardwareConfig.vpvPres.min : hardwareConfig.vpvVac.min) : 0)) / Math.abs(testMetadata.type === 'VPV' 
                        ? (currentTestIndex === 1 ? (hardwareConfig.vpvPres.max - hardwareConfig.vpvPres.min) : (hardwareConfig.vpvVac.max - hardwareConfig.vpvVac.min))
                        : testMetadata.setPressure)) * 100).toFixed(0) : 0)} 
                  max={100} 
                  unit="%" 
                  color="#ff8c00" 
                />
              </div>
              <div className="aether-label">{(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') ? 'OBJETIVO / REF.' : 'PRESIÓN APERTURA'}</div>
              <div className="aether-value-box orange">
                <div className="aether-value">
                  {(testMetadata.type === 'MANOMETRO' || testMetadata.type === 'MANOGRAFO' || testMetadata.type === 'OTROS') && expectedPercentages.length > 0 
                     ? (parseFloat(testMetadata.rangeMin) + ((parseFloat(testMetadata.rangeMax) - parseFloat(testMetadata.rangeMin)) * (expectedPercentages[Math.min(currentCalPointIndex, expectedPercentages.length - 1)] / 100))).toFixed(1) 
                     : peaks.opening} 
                  <span className="aether-unit">{testMetadata.unit}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

export default App;
