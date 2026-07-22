import React, { useCallback, useEffect, useRef, useState } from 'react';
import './App.css';

interface User {
  user_id: number;
  free_upscales_left: number;
  total_upscales: number;
}

interface UpscaleResult {
  job_id: string;
  upscaled_url: string;
  original_url: string;
  status: string;
  free_upscales_left?: number;
}

interface HistoryItem {
  id: string;
  original_url: string;
  upscaled_url: string;
  created_at: string;
}

const API_BASE = import.meta.env.VITE_API_URL || '';
const STARS_COST = 50;

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [originalImage, setOriginalImage] = useState<string | null>(null);
  const [originalPreview, setOriginalPreview] = useState<string | null>(null);
  const [upscaledImage, setUpscaledImage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'upload' | 'history'>('upload');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [sliderPos, setSliderPos] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [imgAspect, setImgAspect] = useState<number | null>(null);
  const compareRef = useRef<HTMLDivElement>(null);

  const updateSliderFromClientX = useCallback((clientX: number) => {
    const el = compareRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSliderPos(Math.min(100, Math.max(0, pct)));
  }, []);

  const handleComparePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSliderFromClientX(e.clientX);
  };

  const handleComparePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    updateSliderFromClientX(e.clientX);
  };

  const handleComparePointerUp = () => setDragging(false);

  const getInitData = () => window.Telegram?.WebApp?.initData || '';

  const resolveUserId = (): number | null => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('user_id');
    if (fromUrl) return parseInt(fromUrl, 10);

    const tgUser = window.Telegram?.WebApp?.initDataUnsafe?.user?.id;
    return tgUser ? tgUser : null;
  };

  const fetchUser = useCallback(async (userId: number) => {
    const res = await fetch(`${API_BASE}/api/user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId }),
    });
    const data = await res.json();
    setUser(data);
  }, []);

  const fetchHistory = useCallback(async (userId: number) => {
    const res = await fetch(`${API_BASE}/api/history/${userId}`);
    if (res.ok) {
      const data = await res.json();
      setHistory(data.history || []);
    }
  }, []);

  useEffect(() => {
    const userId = resolveUserId();
    if (userId) {
      fetchUser(userId);
      fetchHistory(userId);
    }

    if (window.Telegram?.WebApp) {
      window.Telegram.WebApp.ready();
      window.Telegram.WebApp.expand();
    }
  }, [fetchUser, fetchHistory]);

  const processFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setError('Select an image file to continue.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Image must be under 10 MB.');
      return;
    }

    setError(null);
    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      const base64 = dataUrl.split(',')[1];
      setOriginalImage(base64);
      setOriginalPreview(dataUrl);
      setUpscaledImage(null);
      setSliderPos(50);
      setImgAspect(null);
    };
    reader.readAsDataURL(file);
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  };

  const handleUpscale = async (paid = false) => {
    if (!originalImage || !user) return;

    setLoading(true);
    setError(null);
    setUpscaledImage(null);

    try {
      const uploadRes = await fetch(`${API_BASE}/api/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_base64: originalImage }),
      });

      if (!uploadRes.ok) throw new Error('Upload failed');
      const { url: originalUrl } = await uploadRes.json();

      const upscaleRes = await fetch(`${API_BASE}/api/upscale`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: user.user_id,
          image_url: originalUrl,
          init_data: getInitData(),
          paid,
        }),
      });

      if (upscaleRes.status === 402) {
        setError(`Free upscales used. Pay ${STARS_COST} Stars to continue.`);
        return;
      }

      if (!upscaleRes.ok) throw new Error('Upscale failed');

      const result: UpscaleResult = await upscaleRes.json();
      setUpscaledImage(result.upscaled_url);
      setSliderPos(50);
      setUser((prev) => ({
        ...prev!,
        free_upscales_left: result.free_upscales_left ?? Math.max(0, prev!.free_upscales_left - 1),
        total_upscales: prev!.total_upscales + 1,
      }));
      fetchHistory(user.user_id);
    } catch (err) {
      console.error('Upscale failed:', err);
      setError('Enhancing failed. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const handlePayWithStars = async () => {
    const initData = getInitData();
    if (!initData) {
      setError('Open this app from Telegram to pay with Stars.');
      return;
    }

    const res = await fetch(`${API_BASE}/api/validate-init-data`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ init_data: initData }),
    });

    const data = await res.json();
    if (!data.valid) {
      setError('Session expired. Reopen the app from Telegram.');
      return;
    }

    // V2: integrate Telegram.WebApp.openInvoice — for MVP, proceed with paid flag
    await handleUpscale(true);
  };

  const handleShare = () => {
    if (!upscaledImage) return;

    if (window.Telegram?.WebApp) {
      window.Telegram.WebApp.switchInlineQuery('upscaled_photo');
    } else {
      navigator.clipboard.writeText(upscaledImage);
      alert('Image URL copied to clipboard.');
    }
  };

  const resetFlow = () => {
    setOriginalImage(null);
    setOriginalPreview(null);
    setUpscaledImage(null);
    setError(null);
    setImgAspect(null);
  };

  const needsPayment = user !== null && user.free_upscales_left <= 0;
  const freeLeft = user?.free_upscales_left ?? 3;

  return (
    <div className="app">
      <header className="header">
        <div className="wordmark">
          Enhance<span>X 4K</span>
        </div>
        <div className="status-pill">
          <span className="status-dots">
            {[0, 1, 2].map((i) => (
              <span key={i} className={`status-dot ${i < freeLeft ? 'filled' : ''}`} />
            ))}
          </span>
          {user ? `${freeLeft}/3 free` : '···'}
        </div>
      </header>

      <nav className="tabs">
        <button
          className={`tab ${activeTab === 'upload' ? 'active' : ''}`}
          onClick={() => setActiveTab('upload')}
        >
          Upload
        </button>
        <button
          className={`tab ${activeTab === 'history' ? 'active' : ''}`}
          onClick={() => setActiveTab('history')}
        >
          History
        </button>
      </nav>

      <main className="main">
        {error && <div className="error-banner">{error}</div>}

        {activeTab === 'upload' && (
          <div className="upload-section">
            {!originalPreview ? (
              <div
                className={`upload-box ${dragOver ? 'drag-over' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
              >
                <label htmlFor="file-input" className="upload-label">
                  <svg className="upload-icon" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                    <path d="M12 16V4M12 4L7 9M12 4l5 5" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Tap to select a photo
                  <span className="upload-hint">or drag &amp; drop · up to 10 MB</span>
                </label>
                <input
                  id="file-input"
                  type="file"
                  accept="image/*"
                  onChange={handleImageSelect}
                  className="file-input"
                />
              </div>
            ) : (
              !upscaledImage && (
                <>
                  <div className="section-label">Preview</div>
                  <img src={originalPreview} alt="Original" className="preview-img" />
                  <button onClick={resetFlow} className="btn btn-secondary">
                    Choose another photo
                  </button>
                </>
              )
            )}

            {originalImage && !upscaledImage && (
              <>
                {needsPayment ? (
                  <button
                    onClick={handlePayWithStars}
                    disabled={loading || !user}
                    className="btn btn-gold"
                  >
                    {loading ? 'Enhancing…' : `Pay ${STARS_COST} Stars & enhance`}
                  </button>
                ) : (
                  <button
                    onClick={() => handleUpscale(false)}
                    disabled={loading || !user}
                    className="btn btn-primary"
                  >
                    {loading ? 'Enhancing…' : 'Enhance to 4K'}
                  </button>
                )}
              </>
            )}

            {loading && (
              <div className="loading-overlay">
                <div className="spinner" />
                <p>Processing · usually 30–60s</p>
              </div>
            )}
          </div>
        )}

        {activeTab === 'history' && (
          <div className="history-section">
            {history.length === 0 ? (
              <p className="history-placeholder">
                {user ? 'No photos enhanced yet. Upload one to get started.' : 'Loading…'}
              </p>
            ) : (
              <div className="history-grid">
                {history.map((item, i) => (
                  <a
                    key={item.id}
                    href={item.upscaled_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="history-card"
                  >
                    <span className="frame-index">#{String(history.length - i).padStart(2, '0')}</span>
                    <img src={item.upscaled_url} alt="Enhanced" />
                    <span className="date">{new Date(item.created_at).toLocaleDateString()}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {upscaledImage && originalPreview && (
          <div className="results-section">
            <div className="section-label">Drag to compare</div>
            <div
              className="compare"
              ref={compareRef}
              style={{ aspectRatio: imgAspect ? String(imgAspect) : '4 / 3' }}
              onPointerDown={handleComparePointerDown}
              onPointerMove={handleComparePointerMove}
              onPointerUp={handleComparePointerUp}
              onPointerCancel={handleComparePointerUp}
            >
              <img
                src={upscaledImage}
                alt="Enhanced"
                className="compare-img compare-after"
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth && img.naturalHeight) {
                    setImgAspect(img.naturalWidth / img.naturalHeight);
                  }
                }}
              />
              <img
                src={originalPreview}
                alt="Original"
                className="compare-img compare-before"
                draggable={false}
                style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}
              />
              <div className="compare-line" style={{ left: `${sliderPos}%` }} />
              <div className="compare-handle" style={{ left: `${sliderPos}%` }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <path d="M8 6l-5 6 5 6M16 6l5 6-5 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <span className="compare-tag compare-tag-before">BEFORE</span>
              <span className="compare-tag compare-tag-after">4K</span>
            </div>

            <div className="button-group">
              <button onClick={handleShare} className="btn btn-primary">
                Share
              </button>
              <a href={upscaledImage} download className="btn btn-secondary">
                Download
              </a>
            </div>

            <button onClick={resetFlow} className="btn btn-secondary">
              Enhance another photo
            </button>
          </div>
        )}
      </main>

      <footer className="footer">
        After free upscales: <span>{STARS_COST} Stars</span> per photo
      </footer>
    </div>
  );
};

export default App;
