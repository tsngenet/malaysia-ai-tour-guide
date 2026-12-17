import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { parseQrPayload, qrTarget } from '../lib/mapModel.js';

export function ScanQrModal({ onClose, onTourCode }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const sheetRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [mode, setMode] = useState('camera');
  const [manual, setManual] = useState('');
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    sheetRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onCloseRef.current?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      streamRef.current?.getTracks?.().forEach((track) => track.stop());
    };
  }, []);

  function handlePayload(raw) {
    const parsed = parseQrPayload(raw);
    const target = qrTarget(parsed, window.location.origin);
    if (!target) {
      setError('That QR code is not a MAIG journey link or tour code.');
      return;
    }
    if (target.redirect) {
      window.location.assign(target.redirect);
      return;
    }
    onTourCode?.(target.tourCode);
    onClose();
  }

  async function startCamera() {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setMode('manual');
      setError('Camera is not available here. Type the code printed below the QR instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setScanning(true);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const decoder = typeof window.BarcodeDetector === 'function'
        ? new window.BarcodeDetector({ formats: ['qr_code'] })
        : null;
      const tick = async () => {
        const video = videoRef.current;
        if (!streamRef.current || !video) return;
        let raw = null;
        try {
          if (decoder) {
            const codes = await decoder.detect(video);
            if (codes && codes.length > 0) raw = codes[0].rawValue;
          }
          if (!raw && video.videoWidth > 0 && ctx) {
            const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const found = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: 'dontInvert' });
            if (found && found.data) raw = found.data;
          }
        } catch {
          // Frame not ready yet; keep polling.
        }
        if (raw) {
          streamRef.current.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
          setScanning(false);
          handlePayload(raw);
          return;
        }
        if (streamRef.current) setTimeout(tick, 250);
      };
      tick();
    } catch {
      setMode('manual');
      setError('Camera permission was not granted. Type the code printed below the QR instead.');
    }
  }

  return (
    <div className="modal-backdrop-shell" role="dialog" aria-modal="true" aria-label="Scan QR code">
      <div className="ask-modal-sheet scan-qr-sheet" ref={sheetRef} tabIndex={-1}>
        <header className="modal-sheet-header">
          <div>
            <h2 className="modal-title">Scan QR Code</h2>
            <p className="modal-subtitle">Point your camera at the QR shown by your driver or on your booking.</p>
          </div>
          <button type="button" className="btn-modal-close" onClick={onClose} aria-label="Close QR scanner">×</button>
        </header>

        {mode === 'camera' ? (
          <div className="scan-qr-camera-wrap">
            <video ref={videoRef} className="scan-qr-video" playsInline muted aria-label="Camera preview" />
            {!scanning && (
              <button type="button" className="btn-primary-pill" data-testid="scan-qr-start" onClick={startCamera}>
                Start camera
              </button>
            )}
          </div>
        ) : null}

        {error && <p className="landing-error-msg" role="alert">{error}</p>}

        <form
          className="landing-code-form scan-qr-manual"
          onSubmit={(e) => {
            e.preventDefault();
            if (!manual.trim()) return;
            handlePayload(manual.trim());
          }}
        >
          <input
            type="text"
            className="landing-code-input"
            placeholder="Or enter code / paste link"
            value={manual}
            onChange={(e) => {
              setManual(e.target.value);
              setError('');
            }}
            aria-label="Tour code or link"
          />
          <button type="submit" className="btn-code-submit" data-testid="scan-qr-submit">Open</button>
        </form>
      </div>
    </div>
  );
}
