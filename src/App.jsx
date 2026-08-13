import { useState, useEffect, useRef, useCallback } from "react";

// Xiaozhi.me server - lay tu bang dieu khien
// wss://api.xiaozhi.me/mcp/?token=xxx
const SAVED_WS  = localStorage.getItem("xz_ws")  || "";
const SAVED_TOK = localStorage.getItem("xz_tok") || "";

export default function App() {
  const [msgs,       setMsgs]       = useState([]);
  const [input,      setInput]      = useState("");
  const [wsUrl,      setWsUrl]      = useState(SAVED_WS);
  const [token,      setToken]      = useState(SAVED_TOK);
  const [connected,  setConnected]  = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [listening,  setListening]  = useState(false);
  const [speaking,   setSpeaking]   = useState(false);
  const [settings,   setSettings]   = useState(!SAVED_WS); // mo settings neu chua co URL
  const [err,        setErr]        = useState("");

  const ws      = useRef(null);
  const audioCtx= useRef(null);
  const stream  = useRef(null);
  const proc    = useRef(null);
  const bottom  = useRef(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs]);

  // ── Them tin nhan ────────────────────────────────────────────────
  const addMsg = useCallback((role, text, status = "done") => {
    setMsgs(p => [...p, { id: Date.now() + Math.random(), role, text, status, t: new Date().toLocaleTimeString("vi-VN") }]);
  }, []);

  const appendAssistant = useCallback((chunk, done) => {
    setMsgs(p => {
      const last = p[p.length - 1];
      if (last?.role === "assistant" && last.status === "streaming") {
        return [...p.slice(0, -1), { ...last, text: last.text + chunk, status: done ? "done" : "streaming" }];
      }
      return [...p, { id: Date.now(), role: "assistant", text: chunk, status: done ? "done" : "streaming", t: new Date().toLocaleTimeString("vi-VN") }];
    });
  }, []);

  // ── Xu ly tin nhan tu server ─────────────────────────────────────
  const onMessage = useCallback((raw) => {
    if (typeof raw !== "string") { playAudio(raw); return; }
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {
      case "hello":
        addMsg("system", `Ket noi thanh cong | Session: ${msg.session_id || ""}`);
        break;
      case "stt":
        if (msg.text) addMsg("user", msg.text);
        if (msg.is_end) setListening(false);
        break;
      case "llm":
        if (msg.text) appendAssistant(msg.text, !!msg.is_end);
        break;
      case "tts":
        setSpeaking(msg.state === "start" || msg.state === "sentence_start");
        if (msg.text) appendAssistant(msg.text, true);
        break;
      default: break;
    }
  }, [addMsg, appendAssistant]);

  // ── Ket noi WebSocket ────────────────────────────────────────────
  const connect = useCallback(() => {
    if (!wsUrl.trim()) { setSettings(true); return; }
    ws.current?.close();
    setConnecting(true);
    setErr("");

    // Build URL: neu co token ma URL chua co token thi gan vao
    let url = wsUrl.trim();
    if (token.trim() && !url.includes("token=")) {
      url += (url.includes("?") ? "&" : "?") + "token=" + encodeURIComponent(token.trim());
    }

    const sock = new WebSocket(url);
    sock.binaryType = "arraybuffer";

    sock.onopen = () => {
      setConnected(true);
      setConnecting(false);
      // Gui hello theo giao thuc xiaozhi
      sock.send(JSON.stringify({
        type: "hello",
        version: 3,
        transport: "websocket",
        audio_params: { format: "opus", sample_rate: 16000, channels: 1, frame_duration: 60 }
      }));
    };
    sock.onmessage = e => onMessage(e.data);
    sock.onerror   = () => { setErr("Loi ket noi. Kiem tra URL va Token."); setConnecting(false); };
    sock.onclose   = () => { setConnected(false); setConnecting(false); setSpeaking(false); setListening(false); };
    ws.current = sock;
  }, [wsUrl, token, onMessage]);

  const disconnect = () => { ws.current?.close(); ws.current = null; };

  // ── Gui text ─────────────────────────────────────────────────────
  const sendText = () => {
    if (!input.trim() || !connected) return;
    addMsg("user", input.trim());
    ws.current.send(JSON.stringify({ type: "listen", state: "detect", text: input.trim(), source: "text" }));
    setInput("");
  };

  // ── Ghi am ──────────────────────────────────────────────────────
  const startMic = async () => {
    if (!connected) return;
    try {
      stream.current  = await navigator.mediaDevices.getUserMedia({ audio: { sampleRate: 16000, channelCount: 1 } });
      audioCtx.current= new AudioContext({ sampleRate: 16000 });
      const src       = audioCtx.current.createMediaStreamSource(stream.current);
      const processor = audioCtx.current.createScriptProcessor(1024, 1, 1);
      processor.onaudioprocess = e => {
        if (ws.current?.readyState !== 1) return;
        const f32  = e.inputBuffer.getChannelData(0);
        const i16  = new Int16Array(f32.length);
        for (let i = 0; i < f32.length; i++) i16[i] = Math.max(-32768, Math.min(32767, f32[i] * 32768));
        ws.current.send(i16.buffer);
      };
      src.connect(processor);
      processor.connect(audioCtx.current.destination);
      proc.current = processor;
      setListening(true);
      ws.current.send(JSON.stringify({ type: "listen", state: "start" }));
    } catch { setErr("Khong the truy cap microphone."); }
  };

  const stopMic = () => {
    stream.current?.getTracks().forEach(t => t.stop());
    proc.current?.disconnect();
    audioCtx.current?.close();
    setListening(false);
    ws.current?.send(JSON.stringify({ type: "listen", state: "stop" }));
  };

  // ── Phat audio ──────────────────────────────────────────────────
  const playAudio = async (data) => {
    try {
      const ctx = new AudioContext();
      const buf = await ctx.decodeAudioData(data instanceof ArrayBuffer ? data : await data.arrayBuffer());
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start();
    } catch {}
  };

  // ── Luu settings ─────────────────────────────────────────────────
  const saveSettings = () => {
    localStorage.setItem("xz_ws",  wsUrl);
    localStorage.setItem("xz_tok", token);
    setSettings(false);
    setErr("");
  };

  // ─────────────────────────────────────────────────────────────────
  return (
    <div className="app">
      {/* Header */}
      <header className="header">
        <div className="header-left">
          <div className={`dot ${connected ? "on" : connecting ? "blink" : "off"}`} />
          <span className="logo">Tieu Tri AI</span>
          <span className="status-txt">{connected ? "Da ket noi" : connecting ? "Dang ket noi..." : "Chua ket noi"}</span>
        </div>
        <div className="header-right">
          <button className="btn-icon" onClick={() => setSettings(true)} title="Cai dat">&#9881;</button>
          {connected
            ? <button className="btn-danger" onClick={disconnect}>Ngat</button>
            : <button className="btn-primary" onClick={connect} disabled={connecting}>{connecting ? "..." : "Ket noi"}</button>
          }
        </div>
      </header>

      {/* Error */}
      {err && <div className="err-bar">{err}<button onClick={() => setErr("")}>✕</button></div>}

      {/* Chat */}
      <main className="chat">
        {msgs.length === 0 && (
          <div className="empty">
            <div className="empty-icon">&#129302;</div>
            <h2>Tieu Tri AI</h2>
            <p>Ket noi vao xiaozhi.me de bat dau</p>
            <div className="tips">
              <span>&#128161; Nhap text ben duoi</span>
              <span>&#127897; Giu mic de noi</span>
            </div>
          </div>
        )}

        {msgs.map(m => (
          <div key={m.id} className={`msg msg-${m.role}`}>
            <div className="avatar">{m.role === "user" ? "&#128100;" : m.role === "assistant" ? "&#129302;" : "&#8505;"}</div>
            <div className="bubble-wrap">
              <div className="bubble">
                {m.text}
                {m.status === "streaming" && <span className="cursor">&#9611;</span>}
              </div>
              <div className="time">{m.t}</div>
            </div>
          </div>
        ))}

        {speaking && (
          <div className="speaking">
            <span>&#128266;</span>
            <span>AI dang tra loi...</span>
            <div className="waves">{[0,1,2,3,4].map(i => <div key={i} className="wave" style={{ animationDelay: i*0.1+"s" }} />)}</div>
          </div>
        )}
        <div ref={bottom} />
      </main>

      {/* Input */}
      <footer className="footer">
        <button
          className={`btn-mic ${listening ? "active" : ""}`}
          onMouseDown={startMic} onMouseUp={stopMic}
          onTouchStart={startMic} onTouchEnd={stopMic}
          disabled={!connected}
          title="Giu de noi"
        >
          {listening ? "&#128308;" : "&#127897;"}
        </button>
        <input
          className="txt-input"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === "Enter" && !e.shiftKey && sendText()}
          placeholder={connected ? "Nhap tin nhan... (Enter de gui)" : "Ket noi truoc khi chat"}
          disabled={!connected}
        />
        <button className="btn-send" onClick={sendText} disabled={!connected || !input.trim()}>&#10148;</button>
      </footer>

      {/* Settings Modal */}
      {settings && (
        <div className="overlay" onClick={() => wsUrl && setSettings(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-hd">
              <h2>&#9881; Cai dat ket noi xiaozhi.me</h2>
              <button onClick={() => wsUrl && setSettings(false)}>✕</button>
            </div>
            <div className="modal-bd">
              <div className="guide">
                <strong>Lay thong tin tu xiaozhi.me:</strong>
                <ol>
                  <li>Vao <strong>Bang dieu khien</strong> &#8594; click tro ly cua ban</li>
                  <li>Click <strong>Cau hinh</strong> &#8594; tim muc <strong>Ket noi thiet bi</strong></li>
                  <li>Chon <strong>Them thiet bi</strong> &#8594; copy <strong>WebSocket URL</strong></li>
                  <li>URL dang: <code>wss://api.xiaozhi.me/mcp/?token=xxx</code></li>
                </ol>
              </div>
              <label>
                WebSocket URL <span className="req">*</span>
                <input
                  value={wsUrl}
                  onChange={e => setWsUrl(e.target.value)}
                  placeholder="wss://api.xiaozhi.me/mcp/?token=..."
                  spellCheck={false}
                />
              </label>
              <label>
                Token (neu URL chua co)
                <input
                  type="password"
                  value={token}
                  onChange={e => setToken(e.target.value)}
                  placeholder="De trong neu token da co trong URL"
                />
              </label>
            </div>
            <div className="modal-ft">
              {wsUrl && <button className="btn-cancel" onClick={() => setSettings(false)}>Huy</button>}
              <button
                className="btn-primary"
                onClick={() => { saveSettings(); connect(); }}
                disabled={!wsUrl.trim()}
              >
                Luu va Ket noi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
