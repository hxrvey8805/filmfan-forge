import { useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from "react-router-dom";
import { startGuestSession } from '@/lib/guest-session';
import { GeekAvatar } from "@/components/GeekAvatar";
import { ContentLoading } from "@/components/ContentLoading";
import { useViewerSession } from "@/hooks/use-viewer-session";
import "./welcome.css";

export default function Home() {
  const viewer = useViewerSession();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const starting = useRef(false);
  async function begin() {
    if (starting.current) return;
    starting.current = true; setBusy(true); setError('');
    try { await startGuestSession(); navigate('/onboarding'); }
    catch { setError('Couldn’t open CineGeek. Check your connection and try again.'); }
    finally { starting.current = false; setBusy(false); }
  }
  if (viewer === undefined) return <ContentLoading />;
  if (viewer) return <Navigate to="/dashboard" replace />;

  return <main className="welcome-screen">
    <div className="welcome-content">
      <div className="welcome-stage" role="img" aria-label="Arcade Geek waving hello">
        <GeekAvatar look="classic" />
      </div>
      <div className="welcome-brand">
        <h1>Cine<span>Geek</span></h1>
        <p className="welcome-tagline">
          <span className="welcome-tagline-credit">Your cinematic companion.</span>{" "}
          <span className="welcome-tagline-line">Watch. Focus. <em>Play.</em></span>
        </p>
      </div>
      <nav className="welcome-actions" aria-label="Get started">
        <button type="button" disabled={busy} onClick={() => void begin()}>{busy ? 'Opening CineGeek…' : 'Get started'}</button>
        <p className="welcome-guest-note">No account needed.</p>
        <Link to="/auth">Already have an account? Sign in</Link>
      </nav>
      {error && <p className="welcome-error" role="alert">{error}</p>}
    </div>
  </main>;
}
