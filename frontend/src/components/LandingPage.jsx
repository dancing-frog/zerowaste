import { BrandMark } from "./TopBar.jsx";

function LandingNav({ demoToolsEnabled, onEnterApp }) {
  return (
    <header className="topbar">
      <div className="topbar__inner">
        <div className="brand">
          <BrandMark />
        </div>
        <button type="button" className="btn btn-primary" onClick={onEnterApp}>
          {demoToolsEnabled ? "Login / Demo" : "Login"}
        </button>
      </div>
    </header>
  );
}

export default function LandingPage({ demoToolsEnabled, onEnterApp }) {
  return (
    <div className="app-shell">
      <LandingNav demoToolsEnabled={demoToolsEnabled} onEnterApp={onEnterApp} />
      <main className="landing-canvas" aria-label="Landing page content placeholder" />
    </div>
  );
}
