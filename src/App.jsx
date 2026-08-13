import { useState, useEffect, useRef, useCallback } from "react";

const SAVED_WS  = () => localStorage.getItem("xz_ws")  || "";
const SAVED_TOK = () => localStorage.getItem("xz_tok") || "";

export default function App() {
  const [msgs,       setMsgs]       = useState([]);
  const [input,      setInput]      = useState("");
  const [wsUrl,      setWsUrl]      = useState(SAVED_WS);
  const [token,      setToken]      = useState(SAVED_TOK);
  const [connected,  setConnected]  = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [listening,  setListening]  = useState(false);
  const [speaking,   setSpeaking]   = useState(false);
  const [settings,   setSettings]   = useState(!SAVED_WS());
  const [err,        setErr]        = useState("");

  const ws         = useRef(null);
  const audioCtx   = useRef(null);
  const micStream  = useRef(null);
  const processor  = useRef(null);
  const bottom     = useRef(null);
  const reconnTimer= useRef(null);
  const shouldRecon= useRef(false);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs]);

  // cleanup khi unmount
  useEffect(() => () => {
    shouldRecon.current = false;
    clearTimeout(reconnTimer.current);
    ws.current?.close();
  }, []);

  const addMsg = useCallback((role, text, status = "done") => {
    setMsgs(p => [...p, {
      id: Date.now() + Math.random(), role, text, status,
      t: new Date().toLocaleTimeString("vi-VN")
    }]);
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

  const handleMsg = useCallback((raw) => {
    if (typeof raw !== "string") { playAudio(raw); return; }
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {
      case "hello":
        addMsg("system", "Da ket noi vao server xiaozhi");
        break;
      case "stt":
        if (msg.text && msg.text.trim()) addMsg("user", msg.text);
        if (msg.is_end) setListening(false);
        break;
      case "llm":
        if (msg.text) appendAssistant(msg.text, !!msg.is_end);
        break;
      case "tts":
        if (msg.state === "start") setSpeaking(true);
        if (msg.state === "stop")  setSpeaking(false);
        if (msg.text && msg.text.trim()) appendAssistant(msg.text, true);
        break;
      default: break;
    }
  }, [addMsg, appendAssistant]);

  const buildUrl = useCallback(() => {
    let url = wsUrl.trim();
    if (!url) return "";
    const tok = token.trim();
    if (tok && !url.includes("token=")) {
      url += (url.includes("?") ? "&" : "?") + "token=" + encodeURIComponent(tok);
    }
    return url;
  }, [wsUrl, token]);

  const connect = useCallback((manual = false) => {
    const url = buildUrl();
    if (!url) { setSettings(true); return; }

    ws.current?.close();
    setConnecting(true);
    if (manual) setErr("");

    const sock = new WebSocket(url);
    sock.binaryType = "arraybuffer";

    sock.onopen = () => {
      setConnected(true);
      setConnecting(false);
      shouldRecon.current = true;
      // Giao thuc hello cua xiaozhi
      sock.send(JSON.stringify({
        type: "hello",
        version: 3,
        transport: "websocket",
        audio_params: {
          format: "opus",
          sample_rate: 16000,
          channels: 1,
          frame_duration: 60
        }
      }));
    };

    sock.onmessage = e => handleMsg(e.data);

    sock.onerror = () => {
      setErr("Loi ket noi. Kiem tra URL va Token trong cai dat.");
      setConnecting(false);
    };

    sock.onclose = (e) => {
      setConnected(false);
      setConnecting(false);
      setSpeaking(false);
      setListening(false);

      // Auto reconnect neu khong phai nguoi dung tu ngat
      if (shouldRecon.current && e.code !== 1000) {
        addMsg("system", "Mat ket noi. Tu dong ket noi lai sau 3s...");
        reconnTimer.current = setTimeout(() => connect(false), 3000);
      }
    };

    ws.current = sock;
  }, [buildUrl, handleMsg, addMsg]);

  const disconnect = () => {
    shouldRecon.current = false;
    clearTimeout(reconnTimer.current);
    ws.current?.close(1000);
    ws.current = null;
  };

  const sendText = () => {
    if (!input.trim() || !connected) return;
    addMsg("user", input.trim());
    ws.current.send(JSON.stringify({
      type: "listen",
      state: "detect",
      text: input.trim(),
      source: "text"
    }));
    setInput("");
  };

  const startMic = async () => {
    if (!connected) return;
    try {
      micStream.current  = await navigator.mediaDevices.getUserMedia({ audio: { sampleRate: 16000, channelCount: 1 } });
      audioCtx.current   = new AudioContext({ sampleRate: 16000 });
      const src          = audioCtx.current.createMediaStreamSource(micStream.current);
      const proc         = audioCtx.current.createScriptProcessor(1024, 1, 1);
      proc.onaudioprocess = e => {
        if (ws.current?.readyState !== 1) return;
        const f32 = e.inputBuffer.getChannelData(0);
        const i16 = new Int16Array(f32.length);
        for (let i = 0; i < f32.length; i++) {
          i16[i] = Math.max(-32768, Math.min(32767, f32[i] * 32768));
        }
        ws.current.send(i16.buffer);
      };
      src.connect(proc);
      proc.connect(audioCtx.current.destination);
      processor.current = proc;
      setListening(true);
      ws.current.send(JSON.stringify({ type: "listen", state: "start" }));
    } catch {
      setErr("Khong the truy cap microphone.");
    }
  };

  const stopMic = () => {
    micStream.current?.getTracks().forEach(t => t.stop());
    processor.current?.disconnect();
    audioCtx.current?.close();
    setListening(false);
    ws.current?.send(JSON.stringify({ type: "listen", state: "stop" }));
  };

  const playAudio = async (data) => {
    try {
      const ctx = new AudioContext();
      const buf = await ctx.decodeAudioData(
        data instanceof ArrayBuffer ? data : await data.arrayBuffer()
      );
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start();
    } catch {}
  };

  const saveSettings = () => {
    localStorage.setItem("xz_ws",  wsUrl);
    localStorage.setItem("xz_tok", token);
    setSettings(false);
    setErr("");
  };

  return (
    <div className="app">
      {/* Header */}
      <header className="header">
        <div className="header-left">
          <div className={`dot ${connected ? "on" : connecting ? "blink" : "off"}`} />
          <span className="logo">Tieu Tri AI</span>
          <span className="status-txt">
            {connected ? "Da ket noi" : connecting ? "Dang ket noi..." : "Chua ket noi"}
          </span>
        </div>
        <div className="header-right">
          <button className="btn-icon" onClick={() => setSettings(true)} title="Cai dat">
            ⚙️
          </button>
          {connected
            ? <button className="btn-danger" onClick={disconnect}>Ngat</button>
            : <button className="btn-primary" onClick={() => connect(true)} disabled={connecting}>
                {connecting ? "Dang ket noi..." : "Ket noi"}
              </button>
          }
        </div>
      </header>

      {/* Error banner */}
      {err && (
        <div className="err-bar">
          ⚠️ {err}
          <button onClick={() => setErr("")}>✕</button>
        </div>
      )}

      {/* Chat */}
      <main className="chat">
        {msgs.length === 0 && (
          <div className="empty">
            <div style={{ fontSize: "3.5rem" }}>🤖</div>
            <h2>Tieu Tri AI</h2>
            <p>Ket noi vao xiaozhi.me de bat dau tro chuyen</p>
            <div className="tips">
              <span>💡 Nhap text ben duoi</span>
              <span>🎤 Giu mic de noi</span>
            </div>
          </div>
        )}

        {msgs.map(m => (
          <div key={m.id} className={`msg msg-${m.role}`}>
            <div className="avatar">
              {m.role === "user" ? "👤" : m.role === "assistant" ? "🤖" : "ℹ️"}
            </div>
            <div className="bubble-wrap">
              <div className="bubble">
                {m.text}
                {m.status === "streaming" && <span className="cursor">▋</span>}
              </div>
              <div className="time">{m.t}</div>
            </div>
          </div>
        ))}

        {speaking && (
          <div className="speaking">
            <span>🔊</span>
            <span>AI dang tra loi...</span>
            <div className="waves">
              {[0,1,2,3,4].map(i => (
                <div key={i} className="wave" style={{ animationDelay: i * 0.1 + "s" }} />
              ))}
            </div>
          </div>
        )}

        <div ref={bottom} />
      </main>

      {/* Input */}
      <footer className="footer">
        <button
          className={`btn-mic ${listening ? "active" : ""}`}
          onMouseDown={startMic}
          onMouseUp={stopMic}
          onTouchStart={startMic}
          onTouchEnd={stopMic}
          disabled={!connected}
          title="Giu de noi"
        >
          {listening ? "🔴" : "🎤"}
        </button>
        <input
          className="txt-input"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === "Enter" && !e.shiftKey && sendText()}
          placeholder={connected ? "Nhap tin nhan... (Enter de gui)" : "Nhan 'Ket noi' truoc"}
          disabled={!connected}
        />
        <button
          className="btn-send"
          onClick={sendText}
          disabled={!connected || !input.trim()}
        >
          ➤
        </button>
      </footer>

      {/* Settings Modal */}
      {settings && (
        <div className="overlay" onClick={() => wsUrl && setSettings(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-hd">
              <h2>⚙️ Cai dat ket noi</h2>
              {wsUrl && <button onClick={() => setSettings(false)}>✕</button>}
            </div>
            <div className="modal-bd">
              <div className="guide">
                <strong>Lay WebSocket URL tu xiaozhi.me:</strong>
                <ol>
                  <li>Vao <strong>Bang dieu khien</strong> → click card tro ly</li>
                  <li>Click <strong>Cau hinh</strong></li>
                  <li>Tim muc <strong>Ket noi / Thiet bi</strong></li>
                  <li>Click <strong>Them thiet bi</strong> → copy URL</li>
                  <li>URL dang: <code>wss://api.xiaozhi.me/mcp/?token=xxx</code></li>
                </ol>
              </div>

              <label>
                WebSocket URL <span style={{ color: "#ef4444" }}>*</span>
                <input
                  value={wsUrl}
                  onChange={e => setWsUrl(e.target.value)}
                  placeholder="wss://api.xiaozhi.me/mcp/?token=..."
                  spellCheck={false}
                  autoComplete="off"
                />
              </label>

              <label>
                Token (neu URL chua co token)
                <input
                  type="password"
                  value={token}
                  onChange={e => setToken(e.target.value)}
                  placeholder="De trong neu token da co trong URL"
                />
              </label>
            </div>
            <div className="modal-ft">
              {wsUrl && (
                <button className="btn-cancel" onClick={() => setSettings(false)}>Huy</button>
              )}
              <button
                className="btn-primary"
                onClick={() => { saveSettings(); connect(true); }}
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
