import { useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw } from 'lucide-react';
import { playShutter } from '../audio/shutter';
import { CAMERA_CONSTRAINTS } from '../camera/FaceWatcher';

interface PhotoMomentProps {
  /** The session's camera, if it is already on. Otherwise the user is asked for it here. */
  stream: MediaStream | null;
  onKeep: (photo: Blob) => Promise<void>;
  onSkip: () => void;
}

const MAX_WIDTH = 1080;
const TILTS = { before: '-1.5deg', after: '2deg' };

/** The last step of a check-in: an optional picture to keep with the report. */
export function PhotoMoment({ stream, onKeep, onSkip }: PhotoMomentProps) {
  const [own, setOwn] = useState<MediaStream | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [flash, setFlash] = useState(false);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const camera = stream ?? own;

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = camera;
    }
  }, [camera, photo]);

  useEffect(() => () => own?.getTracks().forEach((track) => track.stop()), [own]);
  useEffect(() => () => {
    if (photo) {
      URL.revokeObjectURL(photo.url);
    }
  }, [photo]);

  useEffect(() => {
    if (count === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (count > 1) {
        setCount(count - 1);
        return;
      }
      setCount(null);
      const video = videoRef.current;
      const canvas = document.createElement('canvas');
      const drawing = canvas.getContext('2d');
      if (!video?.videoWidth || !drawing) {
        setError('The camera wasn’t ready. Please try again.');
        return;
      }
      const scale = Math.min(1, MAX_WIDTH / video.videoWidth);
      canvas.width = video.videoWidth * scale;
      canvas.height = video.videoHeight * scale;
      // Mirrored, like the preview, because that is the picture people expect.
      drawing.translate(canvas.width, 0);
      drawing.scale(-1, 1);
      drawing.drawImage(video, 0, 0, canvas.width, canvas.height);
      playShutter();
      setFlash(true);
      window.setTimeout(() => setFlash(false), 450);
      canvas.toBlob(
        (blob) => {
          if (blob) {
            setPhoto({ blob, url: URL.createObjectURL(blob) });
          } else {
            setError('That picture didn’t work. Please try again.');
          }
        },
        'image/jpeg',
        0.9,
      );
    }, 900);
    return () => window.clearTimeout(timer);
  }, [count]);

  const openCamera = async () => {
    setError(null);
    try {
      setOwn(await navigator.mediaDevices.getUserMedia({ video: CAMERA_CONSTRAINTS }));
    } catch {
      setError('Serenity couldn’t use your camera. You can allow it in your browser, or carry on without a picture.');
    }
  };

  const keep = async () => {
    if (!photo) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onKeep(photo.blob);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The picture could not be saved.');
      setSaving(false);
    }
  };

  return (
    <div className="finale-step">
      <h2 className="finale-title">{photo ? 'There you are.' : 'A picture to remember today'}</h2>
      <p className="finale-copy">
        {photo ? 'Would you like to keep this one with your report?' : 'Smile if you feel like it. Any face you have today is fine.'}
      </p>
      <div className="polaroid" style={{ rotate: photo ? TILTS.after : TILTS.before }}>
        <div className="polaroid-window">
          {photo ? (
            <img src={photo.url} alt="The picture you just took" className="polaroid-image polaroid-developing" />
          ) : camera ? (
            <video ref={videoRef} autoPlay playsInline muted className="polaroid-image polaroid-mirror" />
          ) : (
            <button type="button" className="polaroid-empty" onClick={() => void openCamera()}>
              <Camera size={26} strokeWidth={1.5} />
              <span>Turn on my camera</span>
            </button>
          )}
          {count !== null && (
            <span key={count} className="countdown" role="status">
              {count}
            </span>
          )}
          {flash && <span className="flash" />}
        </div>
        <span className="polaroid-caption">{new Date().toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}</span>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="finale-actions">
        {photo ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setPhoto(null)} disabled={saving}>
              <RotateCcw size={15} /> Retake
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void keep()} disabled={saving}>
              {saving ? 'Saving…' : 'Keep it'}
            </button>
          </>
        ) : (
          camera && (
            <button type="button" className="btn btn-primary" onClick={() => setCount(3)} disabled={count !== null}>
              <Camera size={16} /> Take my picture
            </button>
          )
        )}
        <button type="button" className="btn btn-ghost" onClick={onSkip} disabled={saving}>
          No picture today
        </button>
      </div>
      <p className="finale-note">
        Only a picture you keep is saved. It stays on Serenity’s server with this report, and you can remove it at any time.
      </p>
    </div>
  );
}
