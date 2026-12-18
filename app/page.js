'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  ShieldAlert,
  Cpu,
  Download,
  Upload,
  Play,
  Info,
  Crosshair,
  Layers,
  CheckCircle2,
  BatteryCharging,
} from 'lucide-react';
import {
  ResponsiveContainer,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
  Scatter,
  ComposedChart,
} from 'recharts';

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'https://antellay-backend.onrender.com';

const buildApiHeaders = (extraHeaders = {}) => {
  const headers = { ...extraHeaders };
  const apiKey = process.env.NEXT_PUBLIC_AEGIS_API_KEY;
  if (apiKey) {
    headers['X-API-Key'] = apiKey;
  }
  return headers;
};

export default function AegisDashboard() {
  const [activeTab, setActiveTab] = useState('overview');
  const [dataSourceMode, setDataSourceMode] = useState('benchmark'); // 'benchmark' | 'simulated' | 'upload'
  const [selectedChannel, setSelectedChannel] = useState('P-1');
  const [detectorType, setDetectorType] = useState('Isolation Forest (Unsupervised ML)');
  const [thresholdPct, setThresholdPct] = useState(1.0);
  const [uploadedFile, setUploadedFile] = useState(null);

  const [apiData, setApiData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [highlightWindow, setHighlightWindow] = useState(null);

  // Human-in-the-Loop Triage & Pass-Plan Sign-Off State
  const [triageDecisions, setTriageDecisions] = useState({}); // { [timestep]: 'confirmed' | 'dismissed' }
  const [fdSignOff, setFdSignOff] = useState(false);
  const [fdInitials, setFdInitials] = useState('');

  const runAnalysis = async (
    overrideMode = dataSourceMode,
    overrideChannel = selectedChannel,
    overrideDetector = detectorType,
    overrideThreshold = thresholdPct,
    overrideFile = uploadedFile
  ) => {
    setLoading(true);
    setErrorMsg('');
    setHighlightWindow(null);
    setTriageDecisions({});
    setFdSignOff(false);
    setFdInitials('');

    try {
      let response;
      if (overrideMode === 'benchmark') {
        const params = new URLSearchParams({
          channel: overrideChannel,
          detector_type: overrideDetector,
          threshold_pct: String(overrideThreshold),
        });
        response = await fetch(`${API_BASE_URL}/run-inference?${params.toString()}`, {
          headers: buildApiHeaders(),
        });
      } else if (overrideMode === 'simulated') {
        const params = new URLSearchParams({
          detector_type: overrideDetector,
          threshold_pct: String(overrideThreshold),
        });
        response = await fetch(`${API_BASE_URL}/simulated-health-demo?${params.toString()}`, {
          headers: buildApiHeaders(),
        });
      } else {
        if (!overrideFile) {
          setErrorMsg('Please select a .csv or .parquet telemetry file before running inference.');
          setLoading(false);
          return;
        }
        const params = new URLSearchParams({
          detector_type: overrideDetector,
          threshold_pct: String(overrideThreshold),
        });
        const formData = new FormData();
        formData.append('file', overrideFile);

        response = await fetch(`${API_BASE_URL}/upload-telemetry?${params.toString()}`, {
          method: 'POST',
          headers: buildApiHeaders(),
          body: formData,
        });
      }

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || `Request failed with HTTP ${response.status}`);
      }
      setApiData(data);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to connect to AEGIS telemetry backend.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runAnalysis('benchmark', 'P-1', 'Isolation Forest (Unsupervised ML)', 1.0, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleModeSwitch = (mode) => {
    setDataSourceMode(mode);
    if (mode === 'benchmark') {
      runAnalysis('benchmark', selectedChannel, detectorType, thresholdPct, null);
    } else if (mode === 'simulated') {
      runAnalysis('simulated', selectedChannel, detectorType, thresholdPct, null);
    }
  };

  const chartData = useMemo(() => {
    if (!apiData?.predictions) return [];
    return apiData.predictions.slice(-48).map((row) => ({
      ...row,
      anomalyMarker: row.Predicted_Anomaly === 1 ? row.value : null,
    }));
  }, [apiData]);

  const overviewSummary = useMemo(() => {
    if (!apiData) {
      return {
        flaggedCount: 0,
        highSeverityCount: 0,
        maxSeverity: 'None',
        healthScore: 100,
        hasLabels: false,
      };
    }
    const preds = apiData.predictions || [];
    const flagged = preds.filter((p) => p.Predicted_Anomaly === 1);
    const highCount = flagged.filter((p) => p.Severity === 'High').length;
    const maxSeverity =
      highCount > 0 ? 'High' : flagged.length > 0 ? 'Medium' : 'Nominal';
    const penalty = Math.min(65, flagged.length * 3 + highCount * 10);
    const healthScore = Math.max(0, 100 - penalty);
    const hasLabels =
      apiData.metrics?.precision !== null && apiData.metrics?.precision !== undefined;

    return {
      flaggedCount: flagged.length,
      highSeverityCount: highCount,
      maxSeverity,
      healthScore,
      hasLabels,
    };
  }, [apiData]);

  const passPlan = useMemo(() => {
    if (!apiData) return null;

    const triageLog = apiData.triage_log || [];
    const confirmedSteps = triageLog.filter(
      (item) => triageDecisions[item.timestep] === 'confirmed'
    );
    const dismissedCount = triageLog.filter(
      (item) => triageDecisions[item.timestep] === 'dismissed'
    ).length;
    const activeCount = triageLog.length - dismissedCount;

    const subsystem = apiData.root_cause?.primary_suspect || 'General Spacecraft Bus';
    const riskLevel = apiData.predictive_health?.risk_level || 'UNKNOWN';
    const ttc = apiData.predictive_health?.time_to_critical || 'N/A';

    const shouldEscalate = confirmedSteps.length > 0 || riskLevel === 'HIGH RISK';

    const playbooks = {
      'Power / Battery Subsystem': [
        'Confirm ground pass geometry and lock beacon/low-rate omni antenna path.',
        'Shed non-essential payload load to halt battery SoC discharge slope.',
        'Request high-rate duplex dump of battery cell voltage and bus current history.',
        'Verify solar array sun-pointing alignment and bus voltage recovery before clearing Safe Mode.',
      ],
      'Thermal Control Subsystem': [
        'Lock low-rate telemetry beacon and verify radiator/heater relay states.',
        'Disable high-dissipation payload modes to bound thermal excursion.',
        'Downlink full thermistor frame history across the anomalous window.',
        'Confirm steady-state thermal margin recovery before returning to nominal ops.',
      ],
      'Attitude & Orbit Control (ADCS)': [
        'Verify fallback omni antenna link margin (expect fades if tumbling or slewing).',
        'Transition to minimum-risk Sun-pointing Safe Mode and inhibit thruster burns.',
        'Pull gyro, reaction wheel RPM, and star-tracker fault counters.',
        'Require flight dynamics review of attitude determination before resuming science mode.',
      ],
    };

    const defaultSteps = [
      'Confirm pass geometry, Doppler sweep, and low-rate beacon lock.',
      'Hold spacecraft in restricted command set (no irreversible commands).',
      'Downlink full-resolution telemetry frame covering flagged timesteps.',
      'Review correlated channel |Z| deviations offline before returning to nominal monitoring.',
    ];

    const steps = playbooks[subsystem] || defaultSteps;

    return {
      subsystem,
      riskLevel,
      ttc,
      confirmedCount: confirmedSteps.length,
      dismissedCount,
      activeCount,
      shouldEscalate,
      steps,
    };
  }, [apiData, triageDecisions]);

  const handleHighlightWindow = (timestep) => {
    const step = Number(timestep);
    setHighlightWindow({
      x1: Math.max(0, step - 4),
      x2: step + 4,
      target: step,
    });
  };

  const handleExportCsv = () => {
    if (!apiData) return;

    const lines = [
      ['ANTELLAY AEGIS PROTOTYPE TELEMETRY REPORT'],
      ['Source Label', apiData.data_source?.label || ''],
      ['Source Type', apiData.data_source?.type || ''],
      ['Live Spacecraft Feed', String(apiData.data_source?.is_live ?? false)],
      ['Simulated Data', String(apiData.data_source?.is_simulated ?? false)],
      ['Detector Model', detectorType],
      ['Tail Threshold (%)', String(thresholdPct)],
      ['Flagged Anomalies (Window)', String(overviewSummary.flaggedCount)],
      ['Max Severity', overviewSummary.maxSeverity],
      ['Indicative Prototype Health Score', `${overviewSummary.healthScore} / 100`],
      ['Precision', apiData.metrics?.precision != null ? `${apiData.metrics.precision}%` : 'N/A'],
      ['Recall', apiData.metrics?.recall != null ? `${apiData.metrics.recall}%` : 'N/A'],
      ['F1 Score', apiData.metrics?.f1 != null ? `${apiData.metrics.f1}%` : 'N/A'],
      ['False Positive Rate', apiData.metrics?.fpr != null ? `${apiData.metrics.fpr}%` : 'N/A'],
      [
        'Sequences Caught',
        apiData.metrics?.detected_sequences != null
          ? `${apiData.metrics.detected_sequences} / ${apiData.metrics.total_sequences}`
          : 'N/A',
      ],
      ['Mean Detection Delay', apiData.metrics?.mean_detection_delay || 'N/A'],
      ['Primary RCA Hypothesis', apiData.root_cause?.primary_suspect || 'N/A'],
      ['RCA Disclaimer', apiData.root_cause?.disclaimer || ''],
      ['Battery / SoC', apiData.predictive_health?.battery_level || 'N/A'],
      ['Est. Time to Critical', apiData.predictive_health?.time_to_critical || 'N/A'],
      ['Predictive Risk', apiData.predictive_health?.risk_level || 'N/A'],
      ['Confirmed Alerts', String(passPlan?.confirmedCount ?? 0)],
      ['Dismissed Alerts', String(passPlan?.dismissedCount ?? 0)],
      ['FD Sign-Off', fdSignOff && fdInitials.trim() ? fdInitials.trim().toUpperCase() : 'LOCKED'],
      [],
      ['Timestep', 'Observed Value', 'Baseline Value', 'Anomaly Score', 'Severity', 'Pattern', 'Operator Triage'],
      ...(apiData.triage_log || []).map((item) => [
        item.timestep,
        item.value,
        item.baseline_value,
        item.Anomaly_Score,
        item.Severity,
        item.Anomaly_Pattern,
        triageDecisions[item.timestep] || 'pending',
      ]),
    ];

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      lines
        .map((row) =>
          row
            .map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`)
            .join(',')
        )
        .join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `aegis_telemetry_report_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="min-h-screen bg-[#030712] text-slate-100 flex flex-col lg:flex-row font-sans">
      {/* LEFT SIDEBAR */}
      <aside className="w-full lg:w-64 bg-[#050B16] border-b lg:border-b-0 lg:border-r border-[#152338] p-4 flex flex-col justify-between shrink-0">
        <div>
          <div className="flex items-center gap-3 pb-4 border-b border-[#152338]">
            <div className="w-9 h-9 rounded-lg bg-cyan-500/10 border border-cyan-400/30 flex items-center justify-center text-cyan-400">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-wider text-white">AEGIS ANTELLAY</div>
              <div className="text-[10px] font-mono text-cyan-400">AEGIS PROTOTYPE V2.2</div>
            </div>
          </div>

          <nav className="mt-5 space-y-1.5">
            {[
              { id: 'overview', label: 'Overview', icon: Activity },
              { id: 'detection', label: 'AI Anomaly Detection', icon: ShieldAlert },
              { id: 'rca', label: 'Root Cause Analysis', icon: Crosshair },
              { id: 'health', label: 'Predictive Health', icon: BatteryCharging },
              {
                id: 'triage',
                label: 'Triage & Alerts',
                icon: AlertTriangle,
                badge: overviewSummary.flaggedCount,
              },
            ].map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs font-medium transition ${
                    active
                      ? 'bg-cyan-500/10 text-cyan-300 border border-cyan-500/30'
                      : 'text-slate-400 hover:bg-[#0A1628] hover:text-slate-200'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-rose-500/20 text-rose-300 border border-rose-500/40">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="mt-6 pt-4 border-t border-[#152338] space-y-2">
          <button
            onClick={handleExportCsv}
            disabled={!apiData}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#0A1628] hover:bg-[#10223D] border border-[#1E3A5F] text-xs font-mono text-cyan-300 disabled:opacity-40 transition"
          >
            <Download className="w-3.5 h-3.5" />
            EXPORT CSV
          </button>
          <div className="text-[10px] font-mono text-slate-500 leading-relaxed">
            Prototype Decision Support · Human Review Required
          </div>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <main className="flex-1 p-4 lg:p-6 space-y-5 overflow-y-auto">
        {/* GUIDED DEMO FLOW BAR */}
        <div className="bg-[#060D1A] border border-[#152338] rounded-lg px-4 py-2.5 text-[11px] font-mono text-slate-400 flex flex-wrap items-center gap-2">
          <span className="text-cyan-400 font-semibold">DEMO FLOW:</span>
          <span>1. Choose Dataset</span>
          <span>→</span>
          <span>2. Inspect Source/Columns</span>
          <span>→</span>
          <span>3. Run Analysis</span>
          <span>→</span>
          <span>4. Triage Alerts</span>
          <span>→</span>
          <span>5. Review RCA & Health</span>
          <span>→</span>
          <span>6. Sign Off & Export Pass Plan</span>
        </div>

        {/* CONTROL HEADER */}
        <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold tracking-wide text-white">
              TELEMETRY ANOMALY INTELLIGENCE
            </h1>
            <p className="text-xs text-slate-400 mt-1 max-w-xl">
              Benchmark validation, clearly labelled simulated power/thermal demo, or leak-free custom CSV/Parquet analysis.
            </p>
          </div>

          <div className="flex flex-col gap-2.5">
            {/* DATA SOURCE SELECTOR */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-[#030712] border border-[#152338] p-1">
                <button
                  onClick={() => handleModeSwitch('benchmark')}
                  className={`px-3 py-1.5 rounded-md text-[11px] font-mono transition ${
                    dataSourceMode === 'benchmark'
                      ? 'bg-[#0E223D] text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  NASA BENCHMARK
                </button>
                <button
                  onClick={() => handleModeSwitch('simulated')}
                  className={`px-3 py-1.5 rounded-md text-[11px] font-mono transition ${
                    dataSourceMode === 'simulated'
                      ? 'bg-[#0E223D] text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  SIMULATED DEMO
                </button>
                <button
                  onClick={() => setDataSourceMode('upload')}
                  className={`px-3 py-1.5 rounded-md text-[11px] font-mono transition ${
                    dataSourceMode === 'upload'
                      ? 'bg-[#0E223D] text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  CUSTOM UPLOAD
                </button>
              </div>

              {dataSourceMode === 'benchmark' && (
                <select
                  value={selectedChannel}
                  onChange={(e) => setSelectedChannel(e.target.value)}
                  className="bg-[#030712] border border-[#1E3A5F] rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
                >
                  <option value="P-1">Channel P-1 (SMAP Power)</option>
                  <option value="S-1">Channel S-1 (SMAP Solar)</option>
                  <option value="E-1">Channel E-1 (SMAP Thermal)</option>
                  <option value="T-1">Channel T-1 (MSL Thermal)</option>
                  <option value="M-1">Channel M-1 (MSL Mobility)</option>
                  <option value="F-1">Channel F-1 (MSL Avionics)</option>
                </select>
              )}
            </div>

            {/* DETECTOR, THRESHOLD, UPLOAD & RUN BUTTON */}
            <div className="flex flex-wrap items-center gap-2">
              {dataSourceMode === 'upload' && (
                <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#030712] border border-[#1E3A5F] text-xs font-mono text-slate-300 cursor-pointer hover:border-cyan-500/50">
                  <Upload className="w-3.5 h-3.5 text-cyan-400" />
                  <span className="truncate max-w-[180px]">
                    {uploadedFile ? uploadedFile.name : 'Choose .csv / .parquet'}
                  </span>
                  <input
                    type="file"
                    accept=".csv,.parquet"
                    className="hidden"
                    onChange={(e) => setUploadedFile(e.target.files?.[0] || null)}
                  />
                </label>
              )}

              <select
                value={detectorType}
                onChange={(e) => setDetectorType(e.target.value)}
                className="bg-[#030712] border border-[#1E3A5F] rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
              >
                <option value="Isolation Forest (Unsupervised ML)">Isolation Forest</option>
                <option value="Rolling Robust Baseline">Rolling Robust Baseline</option>
              </select>

              <div className="flex items-center gap-1.5 bg-[#030712] border border-[#1E3A5F] rounded-lg px-2.5 py-1.5 text-xs font-mono">
                <span className="text-slate-400">Tail %:</span>
                <input
                  type="number"
                  min={0.5}
                  max={10}
                  step={0.5}
                  value={thresholdPct}
                  onChange={(e) => setThresholdPct(Number(e.target.value))}
                  className="w-12 bg-transparent text-cyan-300 focus:outline-none"
                />
              </div>

              <button
                onClick={() => runAnalysis()}
                disabled={loading}
                className="flex items-center gap-2 px-4 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-mono text-xs font-bold transition disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {loading ? 'RUNNING...' : 'RUN INFERENCE'}
              </button>
            </div>
          </div>
        </div>

        {/* ERROR BANNER */}
        {errorMsg && (
          <div className="bg-rose-950/50 border border-rose-500/40 rounded-xl p-4 text-xs font-mono text-rose-200 flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {apiData && (
          <>
            {/* PROVENANCE DISCLOSURE BANNER */}
            <div className="bg-[#060D1A] border border-cyan-500/30 rounded-xl px-4 py-3 flex items-start gap-3">
              <Info className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div className="text-xs space-y-1">
                <div className="text-slate-200">
                  <span className="font-mono font-bold text-cyan-300 mr-2">
                    [{apiData.data_source?.type?.toUpperCase().replace('_', ' ')}]
                  </span>
                  {apiData.data_source?.disclosure}
                </div>
                <div className="text-[11px] font-mono text-slate-400">
                  Source: {apiData.data_source?.label} · Live:{' '}
                  {String(apiData.data_source?.is_live ?? false)} · Simulated:{' '}
                  {String(apiData.data_source?.is_simulated ?? false)} · Caveat:
                  Dimensionless/batch telemetry; not a live downlink.
                </div>
              </div>
            </div>

            {/* OVERVIEW SUMMARY CARDS */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4">
                <div className="text-[10px] font-mono text-slate-400 uppercase">
                  TELEMETRY & SOURCE
                </div>
                <div className="text-sm font-bold text-white mt-1.5">
                  {apiData.data_source?.label}
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-1">
                  Labels: {overviewSummary.hasLabels ? 'Ground Truth Available' : 'Unlabelled (N/A)'}
                </div>
              </div>

              <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4">
                <div className="text-[10px] font-mono text-slate-400 uppercase">
                  FLAGGED ANOMALIES & MAX SEV
                </div>
                <div className="text-sm font-bold text-white mt-1.5">
                  {overviewSummary.flaggedCount} flagged · Max:{' '}
                  <span
                    className={
                      overviewSummary.maxSeverity === 'High'
                        ? 'text-rose-400'
                        : overviewSummary.maxSeverity === 'Medium'
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                    }
                  >
                    {overviewSummary.maxSeverity}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-1">
                  Detector: {detectorType}
                </div>
              </div>

              <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-slate-400 uppercase">
                    INDICATIVE PROTOTYPE HEALTH SCORE
                  </span>
                  <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[9px] font-mono text-amber-300">
                    NOT OPERATIONAL CERTIFICATION
                  </span>
                </div>
                <div className="text-xl font-bold font-mono text-cyan-300 mt-1.5">
                  {overviewSummary.healthScore} / 100
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-1">
                  Formula: 100 - min(65, flagged_count * 3 + high_severity_count * 10). Prototype heuristic only.
                </div>
              </div>
            </div>

            {/* METRIC METHODOLOGY DISCLOSURE */}
            <div className="text-[11px] font-mono text-slate-400 px-1">
              <span className="text-slate-300 font-semibold">Evaluation Basis:</span> Dataset ={' '}
              {apiData.data_source?.label} · Split ={' '}
              {dataSourceMode === 'benchmark'
                ? 'Official Telemanom train/test split'
                : 'Chronological 60% train / 40% test split'}{' '}
              · Labels = {overviewSummary.hasLabels ? 'Ground truth present' : 'Unlabelled (N/A)'} · Method =
              Pointwise classification & contiguous sequence detection/delay.
            </div>

            {/* REAL EVALUATION METRICS ROW */}
            <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
              {[
                {
                  label: 'PRECISION',
                  val:
                    apiData.metrics?.precision != null
                      ? `${apiData.metrics.precision}%`
                      : 'N/A',
                },
                {
                  label: 'RECALL',
                  val:
                    apiData.metrics?.recall != null ? `${apiData.metrics.recall}%` : 'N/A',
                },
                {
                  label: 'F1 SCORE',
                  val: apiData.metrics?.f1 != null ? `${apiData.metrics.f1}%` : 'N/A',
                  accent: true,
                },
                {
                  label: 'FALSE POS RATE',
                  val: apiData.metrics?.fpr != null ? `${apiData.metrics.fpr}%` : 'N/A',
                },
                {
                  label: 'SEQ CAUGHT',
                  val:
                    apiData.metrics?.detected_sequences != null
                      ? `${apiData.metrics.detected_sequences} / ${apiData.metrics.total_sequences}`
                      : 'N/A',
                },
                {
                  label: 'MEAN DELAY',
                  val: apiData.metrics?.mean_detection_delay || 'N/A',
                },
              ].map((m, idx) => (
                <div
                  key={idx}
                  className="bg-[#060D1A] border border-[#152338] rounded-xl p-3.5"
                >
                  <div className="text-[10px] font-mono text-slate-400">{m.label}</div>
                  <div
                    className={`text-lg font-bold font-mono mt-1 ${
                      m.accent ? 'text-cyan-300' : 'text-white'
                    }`}
                  >
                    {m.val}
                  </div>
                </div>
              ))}
            </div>

            {/* SIGNAL & ANOMALY CHART */}
            {(activeTab === 'overview' || activeTab === 'detection') && (
              <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-sm font-bold text-white tracking-wide">
                      TELEMETRY SIGNAL & ANOMALY DETECTION
                    </h2>
                    <p className="text-xs text-slate-400">
                      Observed signal vs. causal rolling baseline (last 48 timesteps)
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-[11px] font-mono">
                    <span className="flex items-center gap-1.5 text-cyan-300">
                      <span className="w-2.5 h-0.5 bg-cyan-400 inline-block" /> Observed
                    </span>
                    <span className="flex items-center gap-1.5 text-slate-400">
                      <span className="w-2.5 h-0.5 bg-slate-500 inline-block" /> Baseline
                    </span>
                    <span className="flex items-center gap-1.5 text-pink-400">
                      <span className="w-2 h-2 rounded-full bg-pink-500 inline-block" /> Predicted Anomaly
                    </span>
                    {highlightWindow && (
                      <button
                        onClick={() => setHighlightWindow(null)}
                        className="text-amber-300 underline"
                      >
                        Clear Window (T+{highlightWindow.target})
                      </button>
                    )}
                  </div>
                </div>

                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#152338" />
                      <XAxis dataKey="timestep" stroke="#64748B" fontSize={11} />
                      <YAxis stroke="#64748B" fontSize={11} domain={['auto', 'auto']} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#050B16',
                          borderColor: '#1E3A5F',
                          fontSize: '12px',
                        }}
                      />
                      {highlightWindow && (
                        <ReferenceArea
                          x1={highlightWindow.x1}
                          x2={highlightWindow.x2}
                          fill="#F59E0B"
                          fillOpacity={0.18}
                          stroke="#F59E0B"
                          strokeOpacity={0.5}
                        />
                      )}
                      <Line
                        type="monotone"
                        dataKey="value"
                        stroke="#22D3EE"
                        strokeWidth={2}
                        dot={false}
                        name="Observed"
                      />
                      <Line
                        type="monotone"
                        dataKey="baseline_value"
                        stroke="#64748B"
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                        dot={false}
                        name="Baseline"
                      />
                      <Scatter
                        dataKey="anomalyMarker"
                        fill="#EC4899"
                        name="Predicted Anomaly"
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* LOWER PANELS: RCA + PREDICTIVE HEALTH + TRIAGE */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* ROOT CAUSE ANALYSIS */}
              {(activeTab === 'overview' || activeTab === 'rca') && (
                <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-xs font-bold tracking-wider text-white uppercase">
                        ROOT CAUSE HYPOTHESES
                      </h3>
                      <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] font-mono text-amber-300">
                        HYPOTHESIS ONLY
                      </span>
                    </div>

                    <div className="text-[11px] text-amber-300/90 mb-3">
                      {apiData.root_cause?.disclaimer}
                    </div>

                    <div className="text-[10px] font-mono text-slate-400 uppercase">
                      TOP RANKED SUBSYSTEM
                    </div>
                    <div className="text-sm font-bold text-rose-300 mt-1 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      {apiData.root_cause?.primary_suspect}
                    </div>

                    <div className="mt-3 space-y-1.5">
                      {(apiData.root_cause?.ranked_hypotheses || []).map((hyp, i) => (
                        <div
                          key={i}
                          className="bg-[#081220] border border-[#152338] rounded p-2 text-[11px] font-mono"
                        >
                          <div className="text-slate-200 font-semibold">
                            #{i + 1} {hyp.subsystem}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {hyp.uncertainty}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="mt-3 space-y-1.5">
                      {(apiData.root_cause?.evidence || []).map((ev, i) => (
                        <div
                          key={i}
                          className="bg-[#081220] border border-[#152338] rounded p-2 text-[11px] font-mono text-slate-300"
                        >
                          {ev}
                        </div>
                      ))}
                    </div>

                    {/* MULTI-CHANNEL DEVIATION SHARE */}
                    {apiData.multi_channel?.is_multi_channel &&
                      apiData.multi_channel?.top_contributors?.length > 0 && (
                        <div className="mt-2.5 bg-[#081220] border border-[#152338] rounded p-2 text-[10px] font-mono space-y-1">
                          <div className="text-slate-400 uppercase">
                            Channel Deviation Share (Multi-Channel)
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {apiData.multi_channel.top_contributors.slice(0, 4).map((ch, idx) => (
                              <span
                                key={idx}
                                className="px-1.5 py-0.5 rounded bg-[#0A1628] border border-[#1E3A5F] text-cyan-300"
                              >
                                {ch.channel}: {ch.contribution_pct}% (|Z|={ch.mean_abs_z})
                              </span>
                            ))}
                          </div>
                          {apiData.multi_channel?.correlated_pairs?.length > 0 && (
                            <div className="text-slate-400 pt-0.5">
                              Co-occurrence:{' '}
                              {apiData.multi_channel.correlated_pairs
                                .slice(0, 2)
                                .map((p) => `${p.channels.join(' ↔ ')} (r=${p.correlation})`)
                                .join(', ')}
                            </div>
                          )}
                        </div>
                      )}
                  </div>

                  {apiData.multi_channel?.caveat && (
                    <div className="mt-3 pt-2.5 border-t border-[#152338] text-[10px] font-mono text-slate-400">
                      {apiData.multi_channel.caveat}
                    </div>
                  )}
                </div>
              )}

              {/* PREDICTIVE HEALTH */}
              {(activeTab === 'overview' || activeTab === 'health') && (
                <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-xs font-bold tracking-wider text-white uppercase">
                        PREDICTIVE HEALTH
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                          apiData.predictive_health?.available
                            ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {apiData.predictive_health?.available ? 'COMPUTED' : 'UNAVAILABLE'}
                      </span>
                    </div>

                    <div className="space-y-3 mt-4 text-xs font-mono">
                      <div className="flex items-center justify-between border-b border-[#152338] pb-2">
                        <span className="text-slate-400">Current Battery / SoC:</span>
                        <span className="text-white font-bold">
                          {apiData.predictive_health?.battery_level || 'N/A'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-b border-[#152338] pb-2">
                        <span className="text-slate-400">Est. Time to Critical:</span>
                        <span className="text-amber-300 font-bold">
                          {apiData.predictive_health?.time_to_critical || 'N/A'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-b border-[#152338] pb-2">
                        <span className="text-slate-400">Risk Classification:</span>
                        <span
                          className={`font-bold ${
                            apiData.predictive_health?.risk_level === 'HIGH RISK'
                              ? 'text-rose-400'
                              : apiData.predictive_health?.risk_level === 'MODERATE'
                              ? 'text-amber-400'
                              : 'text-cyan-300'
                          }`}
                        >
                          {apiData.predictive_health?.risk_level || 'N/A'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 pt-2.5 border-t border-[#152338] text-[10px] font-mono text-slate-400">
                    {apiData.predictive_health?.limitation}
                  </div>
                </div>
              )}

              {/* EVIDENCE-FIRST ANOMALY LOG (HUMAN-IN-THE-LOOP PLAYBOOK) */}
              {(activeTab === 'overview' || activeTab === 'triage') && (
                <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-4 flex flex-col">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-bold tracking-wider text-white uppercase">
                      EVIDENCE-FIRST ANOMALY LOG
                    </h3>
                    <Layers className="w-4 h-4 text-cyan-400" />
                  </div>

                  {!apiData.triage_log || apiData.triage_log.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center text-xs font-mono text-slate-400 py-8">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 mr-2" />
                      No anomalous intervals flagged in test window.
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                      {[...apiData.triage_log].reverse().map((item, idx) => (
                        <div
                          key={idx}
                          className={`bg-[#081220] border rounded-lg p-3 text-[11px] font-mono space-y-1.5 transition ${
                            triageDecisions[item.timestep] === 'dismissed'
                              ? 'border-emerald-500/30 opacity-65'
                              : triageDecisions[item.timestep] === 'confirmed'
                              ? 'border-rose-500/50'
                              : 'border-[#152338]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-white font-bold">
                              Timestep T+{item.timestep}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] ${
                                item.Severity === 'High'
                                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                              }`}
                            >
                              {item.Severity} · {item.Anomaly_Pattern} · Score {item.Anomaly_Score}
                            </span>
                          </div>

                          <div className="text-amber-300/90 text-[10px]">
                            {item.Pattern_Evidence}
                          </div>
                          <div className="text-slate-400 text-[10px]">
                            {item.Supporting_Evidence}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#152338]">
                            <button
                              onClick={() => handleHighlightWindow(item.timestep)}
                              className="inline-flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300"
                            >
                              <Crosshair className="w-3 h-3" />
                              Highlight window on chart
                            </button>

                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() =>
                                  setTriageDecisions((prev) => ({
                                    ...prev,
                                    [item.timestep]:
                                      prev[item.timestep] === 'confirmed'
                                        ? undefined
                                        : 'confirmed',
                                  }))
                                }
                                className={`px-2 py-0.5 rounded text-[10px] font-mono border transition ${
                                  triageDecisions[item.timestep] === 'confirmed'
                                    ? 'bg-rose-500/30 border-rose-400 text-rose-200'
                                    : 'bg-[#0A1628] border-[#1E3A5F] text-slate-300 hover:border-rose-400/60'
                                }`}
                              >
                                {triageDecisions[item.timestep] === 'confirmed'
                                  ? '✓ Confirmed'
                                  : 'Confirm Fault'}
                              </button>

                              <button
                                onClick={() =>
                                  setTriageDecisions((prev) => ({
                                    ...prev,
                                    [item.timestep]:
                                      prev[item.timestep] === 'dismissed'
                                        ? undefined
                                        : 'dismissed',
                                  }))
                                }
                                className={`px-2 py-0.5 rounded text-[10px] font-mono border transition ${
                                  triageDecisions[item.timestep] === 'dismissed'
                                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                                    : 'bg-[#0A1628] border-[#1E3A5F] text-slate-400 hover:border-emerald-400/60'
                                }`}
                              >
                                {triageDecisions[item.timestep] === 'dismissed'
                                  ? 'Dismissed'
                                  : 'Mark Nominal'}
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* DRAFT SAFE-MODE PASS-PLAN GENERATOR (HUMAN-LOCKED) */}
            {passPlan && (
              <div className="bg-[#060D1A] border border-[#152338] rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold tracking-wider text-white uppercase">
                      DRAFT SAFE-MODE PASS-PLAN GENERATOR
                    </h3>
                    <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                      Target: {passPlan.subsystem} · Confirmed: {passPlan.confirmedCount} · Dismissed:{' '}
                      {passPlan.dismissedCount} · Risk: {passPlan.riskLevel} (TTC: {passPlan.ttc})
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold border ${
                      fdSignOff
                        ? 'bg-emerald-500/15 border-emerald-400 text-emerald-300'
                        : 'bg-amber-500/10 border-amber-500/40 text-amber-300'
                    }`}
                  >
                    {fdSignOff
                      ? 'UNLOCKED · SIGNED OFF'
                      : 'LOCKED DRAFT · REQUIRES FD SIGN-OFF'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {passPlan.steps.map((stepText, idx) => (
                    <div
                      key={idx}
                      className="bg-[#081220] border border-[#152338] rounded-lg p-3 text-xs font-mono text-slate-200 flex items-start gap-2.5"
                    >
                      <span className="text-cyan-400 font-bold">{idx + 1}.</span>
                      <span>{stepText}</span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-3 border-t border-[#152338]">
                  <label className="flex items-center gap-2 text-xs font-mono text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fdSignOff}
                      onChange={(e) => setFdSignOff(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    <span>
                      I authorize this draft contingency checklist (Flight Director Sign-Off)
                    </span>
                  </label>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Initials (e.g. SV)"
                      value={fdInitials}
                      onChange={(e) => setFdInitials(e.target.value)}
                      className="w-32 bg-[#030712] border border-[#1E3A5F] rounded px-2.5 py-1.5 text-xs font-mono text-slate-200 focus:outline-none"
                    />
                    <button
                      disabled={!fdSignOff || !fdInitials.trim()}
                      onClick={() => {
                        const text = [
                          `AEGIS DRAFT SAFE-MODE PASS PLAN`,
                          `Subsystem: ${passPlan.subsystem}`,
                          `Risk: ${passPlan.riskLevel} | TTC: ${passPlan.ttc}`,
                          `Confirmed Alerts: ${passPlan.confirmedCount} | Dismissed: ${passPlan.dismissedCount}`,
                          `Signed Off By: ${fdInitials.trim().toUpperCase()}`,
                          ``,
                          ...passPlan.steps.map((s, i) => `${i + 1}. ${s}`),
                        ].join('\n');
                        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `aegis_pass_plan_${Date.now()}.txt`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className="px-3 py-1.5 rounded bg-cyan-400 text-slate-950 font-mono text-xs font-bold disabled:opacity-40 transition"
                    >
                      EXPORT PASS PLAN
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
