import React, { useMemo, useRef, useState } from 'react';
import {
  Code2,
  Sparkles,
  Play,
  Upload,
  Trash2,
  Eye,
  EyeOff,
  Check,
  AlertTriangle,
  SlidersHorizontal,
  Wand2,
  Plus,
} from 'lucide-react';
import { Candle, Timeframe } from '../../utils/stockCandles.ts';
import {
  ActivePineScript,
  PINE_PRESET_TEMPLATES,
  compileAndRunPineScript,
} from '../../utils/pineScriptEngine.ts';

interface PineScriptStudioProps {
  ticker: string;
  timeframe: Timeframe;
  candles: Candle[];
  activeScripts: ActivePineScript[];
  onInjectScript: (script: ActivePineScript) => void;
  onToggleScript: (id: string) => void;
  onRemoveScript: (id: string) => void;
  onUpdateScriptOverrides: (id: string, overrides: Record<string, number | boolean | string>) => void;
}

const AI_QUICK_PROMPTS = [
  'EMA 9/21 pullback strategy with RSI filter and 2x ATR stop',
  'SuperTrend + ADX trend continuation with Buy/Sell arrows',
  'Bollinger Bands squeeze breakout strategy with TP/SL',
  'Stochastic + RSI double oversold oscillator sub-pane',
];

export const PineScriptStudio: React.FC<PineScriptStudioProps> = ({
  ticker,
  timeframe,
  candles,
  activeScripts,
  onInjectScript,
  onToggleScript,
  onRemoveScript,
  onUpdateScriptOverrides,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [editingScriptId, setEditingScriptId] = useState<string | null>(
    activeScripts[0]?.id || null
  );
  const [scriptName, setScriptName] = useState<string>(
    activeScripts[0]?.name || PINE_PRESET_TEMPLATES[0].name
  );
  const [code, setCode] = useState<string>(
    activeScripts[0]?.code || PINE_PRESET_TEMPLATES[0].code
  );
  const [sourceTag, setSourceTag] = useState<ActivePineScript['source']>(
    activeScripts[0]?.source || 'preset'
  );
  const [draftOverrides, setDraftOverrides] = useState<Record<string, number | boolean | string>>(
    activeScripts[0]?.inputOverrides || {}
  );
  const [aiExplanation, setAiExplanation] = useState<string>(
    activeScripts[0]?.explanation || ''
  );

  // AI Builder state
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiMode, setAiMode] = useState<'auto' | 'indicator' | 'strategy'>('auto');
  const [modifyCurrentWithAi, setModifyCurrentWithAi] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const livePreview = useMemo(() => {
    return compileAndRunPineScript(code, candles, draftOverrides);
  }, [code, candles, draftOverrides]);

  const showNotice = (msg: string) => {
    setStatusNotice(msg);
    setTimeout(() => setStatusNotice(null), 3000);
  };

  const handleLoadPreset = (presetId: string) => {
    const preset = PINE_PRESET_TEMPLATES.find((p) => p.id === presetId);
    if (!preset) return;
    setEditingScriptId(null);
    setScriptName(preset.name);
    setCode(preset.code);
    setSourceTag('preset');
    setDraftOverrides({});
    setAiExplanation(preset.description);
    setAiError(null);
  };

  const handleSelectActiveScript = (script: ActivePineScript) => {
    setEditingScriptId(script.id);
    setScriptName(script.name);
    setCode(script.code);
    setSourceTag(script.source);
    setDraftOverrides(script.inputOverrides || {});
    setAiExplanation(script.explanation || '');
    setAiError(null);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (!content.trim()) return;
      const baseName = file.name.replace(/\.(pine|txt)$/i, '') || 'Uploaded Pine Script';
      setEditingScriptId(null);
      setScriptName(baseName);
      setCode(content);
      setSourceTag('file');
      setDraftOverrides({});
      setAiExplanation(`Loaded from file ${file.name}`);
      showNotice(`Loaded ${file.name}`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleInject = (
    overrideName?: string,
    overrideCode?: string,
    overrideSource?: ActivePineScript['source'],
    overrideExplanation?: string
  ) => {
    const targetCode = overrideCode ?? code;
    const evalCheck = compileAndRunPineScript(targetCode, candles, draftOverrides);
    if (!evalCheck.ok) {
      setAiError(
        `Cannot inject: Line ${evalCheck.errors[0]?.line || 1} — ${evalCheck.errors[0]?.message}`
      );
      return;
    }

    const finalTitle =
      (overrideName ?? scriptName).trim() || evalCheck.meta.title || 'Custom Pine Script';
    const id = editingScriptId || `pine_${Date.now()}`;

    onInjectScript({
      id,
      name: finalTitle,
      code: targetCode,
      enabled: true,
      source: overrideSource ?? sourceTag,
      inputOverrides: Object.keys(draftOverrides).length > 0 ? draftOverrides : undefined,
      explanation: overrideExplanation ?? aiExplanation,
      updatedAt: Date.now(),
    });
    setEditingScriptId(id);
    setAiError(null);
    showNotice(`Injected "${finalTitle}" onto ${ticker} chart`);
  };

  const handleAiGenerate = async (autoInject: boolean) => {
    if (!aiPrompt.trim() || aiPrompt.trim().length < 4) {
      setAiError('Describe what indicator or strategy you want AI to build.');
      return;
    }
    setIsGenerating(true);
    setAiError(null);
    try {
      const resp = await fetch('/api/pine/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: aiPrompt.trim(),
          mode: aiMode,
          ticker,
          timeframe,
          currentCode: modifyCurrentWithAi ? code : undefined,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data?.error || `AI request failed (${resp.status})`);
      }

      const generatedCode = String(data.pineCode || '').trim();
      const generatedName = String(data.name || 'AI Pine Script');
      const generatedExplanation = String(data.explanation || '');

      setEditingScriptId(modifyCurrentWithAi ? editingScriptId : null);
      setScriptName(generatedName);
      setCode(generatedCode);
      setSourceTag('ai');
      setDraftOverrides({});
      setAiExplanation(generatedExplanation);

      if (autoInject) {
        const evalCheck = compileAndRunPineScript(generatedCode, candles, {});
        if (!evalCheck.ok) {
          setAiError(
            `AI generated code has a syntax issue at Line ${evalCheck.errors[0]?.line}: ${evalCheck.errors[0]?.message}. Review it in the editor below.`
          );
          return;
        }
        const id = modifyCurrentWithAi && editingScriptId ? editingScriptId : `pine_${Date.now()}`;
        onInjectScript({
          id,
          name: generatedName,
          code: generatedCode,
          enabled: true,
          source: 'ai',
          explanation: generatedExplanation,
          updatedAt: Date.now(),
        });
        setEditingScriptId(id);
        showNotice(`AI built & injected "${generatedName}" onto ${ticker} chart`);
      } else {
        showNotice(`AI generated "${generatedName}" — review or click Inject on Chart`);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Failed to generate Pine Script.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleInputChange = (key: string, value: number | boolean | string) => {
    const next = { ...draftOverrides, [key]: value };
    setDraftOverrides(next);
    if (editingScriptId && activeScripts.some((s) => s.id === editingScriptId)) {
      onUpdateScriptOverrides(editingScriptId, next);
    }
  };

  const lineCount = code.split('\n').length;

  return (
    <div className="rounded-2xl bg-[#080e18] border border-[#162540] p-4 sm:p-5 space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#142036]">
        <div>
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-[#0df2c9]" />
            <h3 className="text-sm font-bold text-white">Pine Script Studio &amp; AI Builder</h3>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Load TradingView Pine v4/v5 scripts or ask AI to build indicators &amp; strategies on{' '}
            <span className="font-mono text-slate-200">{ticker}</span>{' '}
            <span aria-hidden="true">·</span>{' '}
            <span className="font-mono text-teal-300">{timeframe}</span>{' '}
            <span aria-hidden="true">·</span>{' '}
            <span className="font-mono tabular-nums">{candles.length} bars</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {statusNotice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#0df2c9]">
              <Check className="w-3.5 h-3.5" />
              {statusNotice}
            </span>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".pine,.txt"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1626] hover:bg-[#14223b] border border-[#1c2e4c] text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-teal-400" />
            <span>Load .pine File</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingScriptId(null);
              setScriptName('Custom Pine Indicator');
              setSourceTag('custom');
              setDraftOverrides({});
              setAiExplanation('');
              setCode(`//@version=5
indicator("My Custom EMA", shorttitle="MyEMA", overlay=true)
len = input.int(20, "EMA Length", minval=2, maxval=200)
emaLine = ta.ema(close, len)
plot(emaLine, title="EMA", color=#0df2c9, linewidth=2)`);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1626] hover:bg-[#14223b] border border-[#1c2e4c] text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-slate-400" />
            <span>New Script</span>
          </button>
        </div>
      </div>

      {/* Section 1: AI Pine Script Builder */}
      <div className="rounded-xl bg-[#060b14] border border-[#182947] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-teal-300">
            <Sparkles className="w-3.5 h-3.5 text-[#0df2c9]" />
            <span>Ask AI to Build &amp; Inject Pine Script</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={modifyCurrentWithAi}
                onChange={(e) => setModifyCurrentWithAi(e.target.checked)}
                className="rounded border-[#24395e] bg-[#0a1220] accent-[#0df2c9]"
              />
              <span>Modify code in editor</span>
            </label>

            <div className="flex items-center rounded-lg bg-[#0a111f] border border-[#1a2b46] p-0.5 text-[11px] font-mono">
              {(['auto', 'indicator', 'strategy'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setAiMode(m)}
                  className={`px-2 py-0.5 rounded capitalize transition-colors cursor-pointer ${
                    aiMode === m
                      ? 'bg-teal-500/20 text-[#0df2c9] font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isGenerating) {
                e.preventDefault();
                handleAiGenerate(true);
              }
            }}
            placeholder="e.g. Build an EMA 9/21 pullback strategy with RSI > 50 filter, 1.8x ATR stop and Buy/Sell arrows..."
            className="flex-1 px-3 py-2 rounded-lg bg-[#0b1322] border border-[#1b2e4d] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#0df2c9]"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => handleAiGenerate(false)}
              className="px-3 py-2 rounded-lg bg-[#0f1b2e] hover:bg-[#172844] border border-[#22395e] text-xs font-semibold text-slate-200 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isGenerating ? 'Building...' : 'Generate Code'}
            </button>
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => handleAiGenerate(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0df2c9] hover:bg-[#19ffd6] text-slate-950 text-xs font-bold disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>{isGenerating ? 'Generating...' : 'Build & Inject'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-500 mr-1">Ideas:</span>
          {AI_QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setAiPrompt(q)}
              className="px-2 py-0.5 rounded bg-[#0c1424] hover:bg-[#13213a] border border-[#1a2b46] text-slate-300 hover:text-white transition-colors cursor-pointer text-left"
            >
              {q}
            </button>
          ))}
        </div>

        {aiError && (
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-xs text-rose-300">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{aiError}</span>
          </div>
        )}
      </div>

      {/* Section 2: Curated Templates + Active Injected Scripts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left/Main: Code Editor + Parameter Tuner */}
        <div className="xl:col-span-8 space-y-3">
          {/* Template Selector & Script Name */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <input
                type="text"
                value={scriptName}
                onChange={(e) => setScriptName(e.target.value)}
                placeholder="Script display name"
                className="flex-1 px-3 py-1.5 rounded-lg bg-[#060b14] border border-[#1a2b46] text-xs font-semibold text-white focus:outline-none focus:border-[#0df2c9]"
              />
              <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap">
                {livePreview.meta.type === 'strategy' ? 'Strategy' : 'Indicator'}{' '}
                <span aria-hidden="true">·</span>{' '}
                {livePreview.meta.overlay ? 'Overlay' : 'Sub-pane'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="Load Pine Script template"
                value=""
                onChange={(e) => {
                  if (e.target.value) handleLoadPreset(e.target.value);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#0b1322] border border-[#1b2e4d] text-xs text-slate-200 focus:outline-none focus:border-[#0df2c9] cursor-pointer"
              >
                <option value="">Load Preset Template...</option>
                {PINE_PRESET_TEMPLATES.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    [{tpl.category}] {tpl.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => handleInject()}
                disabled={!livePreview.ok}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>
                  {editingScriptId && activeScripts.some((s) => s.id === editingScriptId)
                    ? 'Update on Chart'
                    : 'Inject on Chart'}
                </span>
              </button>
            </div>
          </div>

          {aiExplanation && (
            <div className="text-xs text-slate-300 bg-[#060b14] border border-[#15243e] rounded-lg px-3 py-2">
              {aiExplanation}
            </div>
          )}

          {/* Code Editor */}
          <div className="rounded-xl overflow-hidden border border-[#1a2b46] bg-[#050912]">
            <div className="flex items-center justify-between px-3 py-1.5 bg-[#0a1220] border-b border-[#162540] text-[11px] font-mono text-slate-400">
              <span>Pine Script v{livePreview.meta.version}</span>
              <span>
                {lineCount} lines <span aria-hidden="true">·</span>{' '}
                {livePreview.ok ? (
                  <span className="text-emerald-400">
                    Compiled ({livePreview.plots.length} plots, {livePreview.markers.length} markers)
                  </span>
                ) : (
                  <span className="text-rose-400">{livePreview.errors.length} error(s)</span>
                )}
              </span>
            </div>
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              rows={13}
              className="w-full p-3 bg-[#050912] text-slate-100 font-mono text-xs leading-relaxed focus:outline-none resize-y"
              placeholder="//@version=5&#10;indicator('My Indicator', overlay=true)"
            />
          </div>

          {/* Compiler Errors / Warnings */}
          {!livePreview.ok && livePreview.errors.length > 0 && (
            <div className="p-2.5 rounded-lg bg-rose-950/35 border border-rose-500/40 space-y-1 text-xs font-mono text-rose-300">
              {livePreview.errors.map((err, i) => (
                <div key={i}>
                  Line {err.line}: {err.message}
                </div>
              ))}
            </div>
          )}

          {livePreview.ok && livePreview.warnings.length > 0 && (
            <div className="p-2 rounded-lg bg-amber-950/25 border border-amber-500/30 text-[11px] font-mono text-amber-300">
              {livePreview.warnings.join(' · ')}
            </div>
          )}

          {/* Interactive input.* Parameter Tuner */}
          {livePreview.inputs.length > 0 && (
            <div className="rounded-xl bg-[#060b14] border border-[#162540] p-3 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#0df2c9]" />
                <span>Script Inputs (Live Tuning)</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {livePreview.inputs.map((inp) => {
                  const curVal =
                    draftOverrides[inp.key] !== undefined
                      ? draftOverrides[inp.key]
                      : inp.defaultValue;

                  if (inp.inputType === 'bool') {
                    return (
                      <label
                        key={inp.key}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0b1322] border border-[#192946] text-xs text-slate-200 cursor-pointer"
                      >
                        <span className="truncate">{inp.title}</span>
                        <input
                          type="checkbox"
                          checked={Boolean(curVal)}
                          onChange={(e) => handleInputChange(inp.key, e.target.checked)}
                          className="accent-[#0df2c9]"
                        />
                      </label>
                    );
                  }

                  if (inp.inputType === 'source') {
                    return (
                      <div key={inp.key} className="space-y-1">
                        <label className="text-[11px] text-slate-400 block truncate">
                          {inp.title}
                        </label>
                        <select
                          value={String(curVal)}
                          onChange={(e) => handleInputChange(inp.key, e.target.value)}
                          className="w-full px-2 py-1 rounded-lg bg-[#0b1322] border border-[#192946] text-xs font-mono text-white"
                        >
                          {['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'].map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  }

                  if (inp.inputType === 'string') {
                    return (
                      <div key={inp.key} className="space-y-1">
                        <label className="text-[11px] text-slate-400 block truncate">
                          {inp.title}
                        </label>
                        <input
                          type="text"
                          value={String(curVal)}
                          onChange={(e) => handleInputChange(inp.key, e.target.value)}
                          className="w-full px-2 py-1 rounded-lg bg-[#0b1322] border border-[#192946] text-xs font-mono text-white"
                        />
                      </div>
                    );
                  }

                  return (
                    <div key={inp.key} className="space-y-1">
                      <label className="text-[11px] text-slate-400 block truncate">
                        {inp.title}
                      </label>
                      <input
                        type="number"
                        value={Number(curVal)}
                        min={inp.min}
                        max={inp.max}
                        step={inp.step ?? (inp.inputType === 'float' ? 0.1 : 1)}
                        onChange={(e) => {
                          const parsed =
                            inp.inputType === 'int'
                              ? parseInt(e.target.value, 10)
                              : parseFloat(e.target.value);
                          if (Number.isFinite(parsed)) {
                            handleInputChange(inp.key, parsed);
                          }
                        }}
                        className="w-full px-2 py-1 rounded-lg bg-[#0b1322] border border-[#192946] text-xs font-mono tabular-nums text-white"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Active Chart Scripts + Live Strategy Backtest Preview */}
        <div className="xl:col-span-4 space-y-4">
          {/* Active Scripts List */}
          <div className="rounded-xl bg-[#060b14] border border-[#162540] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">Active on Chart</span>
              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                {activeScripts.filter((s) => s.enabled).length} / {activeScripts.length} active
              </span>
            </div>

            {activeScripts.length === 0 ? (
              <div className="py-5 text-center text-xs text-slate-500">
                No Pine scripts injected yet. Pick a template, upload a .pine file, or use AI above.
              </div>
            ) : (
              <div className="space-y-1.5">
                {activeScripts.map((s) => {
                  const isEditing = editingScriptId === s.id;
                  return (
                    <div
                      key={s.id}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs transition-colors ${
                        isEditing
                          ? 'bg-[#0e1b2f] border-[#0df2c9]/45'
                          : 'bg-[#0b1322] border-[#192946]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectActiveScript(s)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="font-semibold text-white truncate">{s.name}</div>
                        <div className="text-[10px] font-mono text-slate-400 capitalize">
                          {s.source} <span aria-hidden="true">·</span>{' '}
                          {s.enabled ? 'Visible' : 'Hidden'}
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleScript(s.id)}
                          className="p-1 rounded hover:bg-[#162742] text-slate-300 cursor-pointer"
                          title={s.enabled ? 'Hide from chart' : 'Show on chart'}
                        >
                          {s.enabled ? (
                            <Eye className="w-3.5 h-3.5 text-[#0df2c9]" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onRemoveScript(s.id);
                            if (editingScriptId === s.id) setEditingScriptId(null);
                          }}
                          className="p-1 rounded hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 cursor-pointer"
                          title="Remove script"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Strategy Backtest Telemetry Preview */}
          {livePreview.ok && livePreview.strategyMetrics && (
            <div className="rounded-xl bg-[#060b14] border border-[#162540] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white">Strategy Simulation ({ticker})</span>
                <span className="text-[11px] font-mono text-slate-400">{timeframe}</span>
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-xs">
                <div className="p-2 rounded-lg bg-[#0b1322] border border-[#192946]">
                  <span className="text-[10px] text-slate-400 block">Net Return</span>
                  <strong
                    className={
                      livePreview.strategyMetrics.netProfitPct >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }
                  >
                    {livePreview.strategyMetrics.netProfitPct >= 0 ? '+' : ''}
                    {livePreview.strategyMetrics.netProfitPct.toFixed(2)}%
                  </strong>
                </div>
                <div className="p-2 rounded-lg bg-[#0b1322] border border-[#192946]">
                  <span className="text-[10px] text-slate-400 block">Win Rate</span>
                  <strong className="text-white">
                    {livePreview.strategyMetrics.winRatePct.toFixed(1)}%{' '}
                    <span className="text-[10px] text-slate-400">
                      ({livePreview.strategyMetrics.wins}/{livePreview.strategyMetrics.totalTrades})
                    </span>
                  </strong>
                </div>
                <div className="p-2 rounded-lg bg-[#0b1322] border border-[#192946]">
                  <span className="text-[10px] text-slate-400 block">Profit Factor</span>
                  <strong className="text-[#0df2c9]">
                    {livePreview.strategyMetrics.profitFactor.toFixed(2)}
                  </strong>
                </div>
                <div className="p-2 rounded-lg bg-[#0b1322] border border-[#192946]">
                  <span className="text-[10px] text-slate-400 block">Max Drawdown</span>
                  <strong className="text-rose-300">
                    -{livePreview.strategyMetrics.maxDrawdownPct.toFixed(2)}%
                  </strong>
                </div>
              </div>

              {livePreview.strategyMetrics.trades.length > 0 && (
                <div className="space-y-1 max-h-44 overflow-y-auto pr-1">
                  <div className="text-[10px] font-mono uppercase text-slate-500">
                    Recent Simulated Trades
                  </div>
                  {livePreview.strategyMetrics.trades.slice(0, 8).map((tr, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between text-[11px] font-mono tabular-nums py-1 border-b border-[#121e33] last:border-0"
                    >
                      <span
                        className={
                          tr.side === 'LONG' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'
                        }
                      >
                        {tr.side} · {tr.exitReason}
                      </span>
                      <span className={tr.pnlPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                        {tr.pnlPct >= 0 ? '+' : ''}
                        {tr.pnlPct.toFixed(2)}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
