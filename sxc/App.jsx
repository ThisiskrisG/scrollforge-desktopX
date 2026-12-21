import React, { useEffect, useRef, useState } from 'react';
import { loadMonaco } from './monaco-loader';
import './app.css';

const EXAMPLES = {
  fizzscript: `# FizzScript — beverage temperature recipe
product "Citrus Spark"
beverage soda
setpoint 4
bottle 500
carbonation 2.6
note "Keep crisp, bright bubbles from filler to fridge"`,
  python: `# Python runs in Pyodide
product = "Citrus Spark"
target_c = 4
print(f"{product}: target temperature {target_c}°C")`
};

const INITIAL_PRODUCT = {
  name: 'Citrus Spark',
  type: 'soda',
  setpoint: 4,
  bottle: 500,
  carbonation: 2.6,
  note: 'Keep crisp, bright bubbles from filler to fridge'
};

function interpretFizzScript(source) {
  const product = { ...INITIAL_PRODUCT };
  const commands = {
    product: (value) => { product.name = value; },
    beverage: (value) => {
      if (!['soda', 'water', 'sparkling_water'].includes(value)) {
        throw new Error('beverage must be soda, water, or sparkling_water');
      }
      product.type = value;
    },
    setpoint: (value) => {
      product.setpoint = Number(value);
      if (!Number.isFinite(product.setpoint) || product.setpoint < 0 || product.setpoint > 15) {
        throw new Error('setpoint must be between 0 and 15°C');
      }
    },
    bottle: (value) => {
      product.bottle = Number(value);
      if (!Number.isFinite(product.bottle) || product.bottle < 100 || product.bottle > 3000) {
        throw new Error('bottle size must be between 100 and 3000ml');
      }
    },
    carbonation: (value) => {
      product.carbonation = Number(value);
      if (!Number.isFinite(product.carbonation) || product.carbonation < 0 || product.carbonation > 6) {
        throw new Error('carbonation must be between 0 and 6 volumes');
      }
    },
    note: (value) => { product.note = value; }
  };

  source.split('\n').forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) return;
    const match = line.match(/^([a-z_]+)\s+(.+)$/i);
    if (!match || !commands[match[1]]) {
      throw new Error(`Line ${index + 1}: unknown or malformed command`);
    }
    const [, command, rawValue] = match;
    const value = rawValue.startsWith('"') && rawValue.endsWith('"')
      ? rawValue.slice(1, -1)
      : rawValue;
    try {
      commands[command](value);
    } catch (error) {
      throw new Error(`Line ${index + 1}: ${error.message}`);
    }
  });
  return product;
}

function App() {
  const [language, setLanguage] = useState('fizzscript');
  const [drafts, setDrafts] = useState(EXAMPLES);
  const code = drafts[language];
  const languageRef = useRef(language);
  const [monacoLoaded, setMonacoLoaded] = useState(false);
  const editorRef = useRef(null);
  const editorElRef = useRef(null);
  const monacoRef = useRef(null);
  const workerRef = useRef(null);
  const workerReadyRef = useRef(false);
  const requestCounter = useRef(0);
  const [output, setOutput] = useState('Ready to run your beverage recipe.');
  const [product, setProduct] = useState(INITIAL_PRODUCT);
  const [poppedOut, setPoppedOut] = useState(false);

  useEffect(() => {
    languageRef.current = language;
    if (editorRef.current && monacoLoaded) {
      const model = editorRef.current.getModel();
      if (model) {
        monacoRef.current.editor.setModelLanguage(model, language === 'fizzscript' ? 'fizzscript' : 'python');
      }
      editorRef.current.setValue(code);
    }
  }, [language, monacoLoaded]);

  useEffect(() => {
    const worker = new Worker(new URL('./pyodide-worker.js', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = ({ data }) => {
      if (data.type === 'inited') workerReadyRef.current = true;
      if (data.type === 'result') setOutput(String(data.result || 'Python finished without output.'));
      if (data.type === 'error') setOutput(`Error: ${data.error}`);
    };
    worker.onerror = (error) => setOutput(`Python worker error: ${error.message}`);
    worker.postMessage({ id: ++requestCounter.current, type: 'init' });
    return () => worker.terminate();
  }, []);

  useEffect(() => {
    ensureMonaco().catch((error) => setOutput(`Editor failed to load: ${error.message}`));
  }, []);

  async function ensureMonaco() {
    if (monacoLoaded || !editorElRef.current) return;
    const monaco = await loadMonaco();
    monacoRef.current = monaco;
    if (!monaco.languages.getLanguages().some(({ id }) => id === 'fizzscript')) {
      monaco.languages.register({ id: 'fizzscript' });
      monaco.languages.setMonarchTokensProvider('fizzscript', {
        tokenizer: {
          root: [
            [/#.*/, 'comment'],
            [/"[^"]*"/, 'string'],
            [/\b(product|beverage|setpoint|bottle|carbonation|note)\b/, 'keyword'],
            [/\b(soda|water|sparkling_water)\b/, 'type'],
            [/\b\d+(\.\d+)?\b/, 'number']
          ]
        }
      });
    }
    editorRef.current = monaco.editor.create(editorElRef.current, {
      value: code,
      language: languageRef.current,
      theme: 'vs-dark',
      minimap: { enabled: false },
      automaticLayout: true,
      fontSize: 13,
      scrollBeyondLastLine: false,
      padding: { top: 16 }
    });
    editorRef.current.onDidChangeModelContent(() => {
      setDrafts((previous) => ({
        ...previous,
        [languageRef.current]: editorRef.current.getValue()
      }));
    });
    setMonacoLoaded(true);
  }

  function changeLanguage(event) {
    const nextLanguage = event.target.value;
    languageRef.current = nextLanguage;
    setLanguage(nextLanguage);
  }

  function runCode() {
    if (language === 'fizzscript') {
      try {
        const nextProduct = interpretFizzScript(code);
        setProduct(nextProduct);
        setOutput(`Recipe applied: ${nextProduct.name} · ${nextProduct.setpoint}°C target`);
      } catch (error) {
        setOutput(`FizzScript error: ${error.message}`);
      }
      return;
    }
    if (!workerReadyRef.current) {
      setOutput('Python runtime is starting. Run your code again in a moment.');
      return;
    }
    workerRef.current.postMessage({ id: ++requestCounter.current, type: 'run', code });
  }

  function captureImage(format) {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 720;
    const context = canvas.getContext('2d');
    const background = context.createLinearGradient(0, 0, 1200, 720);
    background.addColorStop(0, '#101925');
    background.addColorStop(1, '#1a3140');
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#63e3c1';
    context.font = '600 22px system-ui, sans-serif';
    context.fillText('THERMOLAB  /  BEVERAGE STUDIO', 72, 76);
    context.fillStyle = '#f2f7f8';
    context.font = '700 54px system-ui, sans-serif';
    context.fillText(product.name, 72, 174);
    context.fillStyle = '#a8bbc4';
    context.font = '22px system-ui, sans-serif';
    context.fillText(`${product.type.replace('_', ' ')}  ·  ${product.bottle} ml bottle`, 72, 218);
    context.fillStyle = '#162832';
    context.beginPath();
    context.roundRect(72, 280, 1056, 250, 28);
    context.fill();
    context.fillStyle = '#a8bbc4';
    context.font = '18px system-ui, sans-serif';
    context.fillText('THERMOSTAT SETPOINT', 112, 338);
    context.fillStyle = '#63e3c1';
    context.font = '700 96px system-ui, sans-serif';
    context.fillText(`${product.setpoint}°C`, 108, 442);
    context.fillStyle = '#a8bbc4';
    context.font = '18px system-ui, sans-serif';
    context.fillText('CARBONATION', 612, 338);
    context.fillStyle = '#f2f7f8';
    context.font = '700 54px system-ui, sans-serif';
    context.fillText(`${product.carbonation} vol`, 608, 416);
    context.fillStyle = '#a8bbc4';
    context.font = '20px system-ui, sans-serif';
    context.fillText(product.note, 72, 594, 1056);
    context.fillStyle = '#6f8792';
    context.font = '16px system-ui, sans-serif';
    context.fillText('Recipe snapshot · Scrollforge ThermoLab', 72, 664);
    const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
    const link = document.createElement('a');
    link.download = `${product.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-recipe.${format}`;
    link.href = canvas.toDataURL(mimeType, format === 'jpg' ? 0.92 : undefined);
    link.click();
  }

  const statusTemperature = (product.setpoint + 1.4).toFixed(1);
  const productType = product.type.replace('_', ' ');

  return (
    <main className="app-shell">
      {poppedOut && <button className="editor-backdrop" aria-label="Close editor pop-out" onClick={() => setPoppedOut(false)} />}
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark">T</div>
          <div>
            <div className="brand-name">thermolab</div>
            <div className="brand-caption">BEVERAGE STUDIO</div>
          </div>
        </div>
        <div className="workspace-name"><span className="online-dot" /> Cold-chain concept / <strong>Prototype 01</strong></div>
        <div className="topbar-actions">
          <span className="saved-state">All changes saved</span>
          <button className="avatar" aria-label="Profile">K</button>
        </div>
      </header>

      <div className="workspace">
        <aside className="sidebar">
          <div className="sidebar-heading">WORKSPACE</div>
          <button className="side-link active"><span>◈</span> Temperature lab</button>
          <button className="side-link"><span>▤</span> Product concepts</button>
          <button className="side-link"><span>◷</span> Test history</button>
          <div className="sidebar-divider" />
          <div className="sidebar-heading">ACTIVE PRODUCT</div>
          <div className="product-mini">
            <div className="mini-bottle"><span /></div>
            <div><strong>{product.name}</strong><small>{productType} · {product.bottle} ml</small></div>
          </div>
          <div className="side-stat"><span>Target temp</span><strong>{product.setpoint}°C</strong></div>
          <div className="side-stat"><span>Carbonation</span><strong>{product.carbonation} vol</strong></div>
          <div className="sidebar-footer"><span className="online-dot" /> Simulator connected</div>
        </aside>

        <section className="main-content">
          <div className="page-heading">
            <div>
              <div className="eyebrow">PRODUCT INNOVATION / THERMAL CONTROL</div>
              <h1>Temperature lab</h1>
              <p>Prototype the perfect pour, from bottling line to first sip.</p>
            </div>
            <div className="heading-tag"><span>●</span> LIVE SIMULATION</div>
          </div>

          <section className="thermostat-card">
            <div className="thermostat-intro">
              <div className="thermostat-icon">⌁</div>
              <div><div className="eyebrow">SMART THERMOSTAT</div><h2>Cold-chain controller</h2></div>
              <div className="cooling-state"><span className="online-dot" /> Cooling active</div>
            </div>
            <div className="thermostat-readings">
              <div className="reading current-reading">
                <span>CHAMBER TEMP</span><strong>{statusTemperature}<small>°C</small></strong><em>Live sensor · simulated</em>
              </div>
              <div className="reading target-reading">
                <span>PRODUCT TARGET</span><strong>{product.setpoint}<small>°C</small></strong><em>{productType} ideal range</em>
              </div>
              <div className="temperature-track">
                <div className="track-labels"><span>WARMER</span><span>OPTIMAL ZONE</span><span>CHILLER</span></div>
                <div className="track-line"><i /><b /></div>
                <div className="track-values"><span>12°C</span><span>{product.setpoint}°C target</span><span>0°C</span></div>
              </div>
            </div>
            <div className="thermostat-footer"><span>◉ Compressor cycling to hold setpoint</span><span>Updated just now</span></div>
          </section>

          <div className="studio-grid">
            <section className={`editor-panel ${poppedOut ? 'popped-out' : ''}`}>
              <div className="panel-heading editor-heading">
                <div><div className="eyebrow">RECIPE IDE</div><h2>Control script</h2></div>
                <div className="editor-tools">
                  <select aria-label="Script language" value={language} onChange={changeLanguage}>
                    <option value="fizzscript">FizzScript</option>
                    <option value="python">Python</option>
                  </select>
                  <button className="icon-button" onClick={() => setPoppedOut((value) => !value)} title={poppedOut ? 'Close pop-out' : 'Pop editor out'}>
                    {poppedOut ? '↙' : '↗'} <span>{poppedOut ? 'Dock' : 'Pop out'}</span>
                  </button>
                </div>
              </div>
              <div className="editor-toolbar"><span className="file-dot" /> recipe.{language === 'fizzscript' ? 'fizz' : 'py'} <span className="toolbar-spacer" /><span>UTF-8</span><span>Spaces: 2</span></div>
              <div className="editor-frame">
                <div className="editor-gutter">{code.split('\n').map((_, index) => <span key={index}>{index + 1}</span>)}</div>
                <div className="editor-host" ref={editorElRef}>
                  {!monacoLoaded && <pre className="fallback-code">{code}</pre>}
                </div>
              </div>
              <div className="editor-bottom">
                <span><span className="online-dot" /> {language === 'fizzscript' ? 'FizzScript interpreter ready' : 'Python / Pyodide'}</span>
                <button className="run-button" onClick={runCode}>▶ <span>Run recipe</span></button>
              </div>
              <div className="console-output"><span>OUTPUT</span><p>{output}</p></div>
            </section>

            <section className="preview-panel">
              <div className="panel-heading">
                <div><div className="eyebrow">PRODUCT PREVIEW</div><h2>On the line</h2></div>
                <div className="export-actions">
                  <button className="icon-button" onClick={() => captureImage('png')}>↓ PNG</button>
                  <button className="icon-button" onClick={() => captureImage('jpg')}>↓ JPG</button>
                </div>
              </div>
              <div className="preview-stage">
                <div className="stage-topline"><span>FILLER STATION / 04</span><span className="preview-live"><i /> LIVE</span></div>
                <div className="bottle-display">
                  <div className={`bottle-shape ${product.type === 'water' ? 'water-bottle' : ''}`}>
                    <div className="bottle-cap" />
                    <div className="bottle-neck" />
                    <div className="bottle-body">
                      <div className="bottle-liquid" />
                      <div className="bottle-label"><b>{product.type === 'water' ? 'PURE' : 'SPARK'}</b><span>{product.name}</span><small>{product.bottle} ML · {productType.toUpperCase()}</small></div>
                    </div>
                  </div>
                  <div className="bottle-shadow" />
                </div>
                <div className="preview-data">
                  <div><span>FILL TEMP</span><strong>{statusTemperature}°C</strong></div>
                  <div><span>SETPOINT</span><strong>{product.setpoint}°C</strong></div>
                  <div><span>CO₂ VOLUME</span><strong>{product.carbonation}</strong></div>
                </div>
              </div>
              <div className="preview-note"><span>✦</span><p>{product.note}</p></div>
              <div className="preview-caption"><span>Concept rendering</span><span>Batch T-042 · Draft</span></div>
            </section>
          </div>
          <div className="statusbar"><span>◉ Thermolab runtime</span><span>FizzScript v1.0</span><span className="status-spacer" /><span>Line 1, Column 1</span></div>
        </section>
      </div>
    </main>
  );
}

export default App;
