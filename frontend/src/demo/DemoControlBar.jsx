import "./demo.css";

const DEMO_TABS = [["volunteer", "Volunteer Dispatch"], ["host", "Host Portal"], ["arena", "Concurrency Arena"]];
const VOLUNTEER_PRESETS = ["vol-priya", "vol-rohan", "vol-aarav"];

export default function DemoControlBar({ activeTab, onSelectTab, volunteerId, onChangeVolunteerId }) {
  return (
    <div className="demo-bar" role="region" aria-label="Demo controls">
      <div className="demo-bar__inner">
        <nav className="demo-tabs" aria-label="Workspace views">
          {DEMO_TABS.map(([id, label]) => (
            <button key={id} type="button" className={`demo-tab${activeTab === id ? " demo-tab--active" : ""}`} onClick={() => onSelectTab(id)} aria-current={activeTab === id ? "page" : undefined}>{label}</button>
          ))}
        </nav>
        <div className="volunteer-picker">
          <span className="volunteer-picker__label">Volunteer</span>
          <div className="volunteer-picker__presets" role="group" aria-label="Volunteer presets">
            {VOLUNTEER_PRESETS.map((p) => <button key={p} type="button" className={`volunteer-pill${volunteerId === p ? " volunteer-pill--active" : ""}`} onClick={() => onChangeVolunteerId(p)}>{p}</button>)}
          </div>
          <input type="text" className="volunteer-picker__input" value={volunteerId} onChange={(e) => onChangeVolunteerId(e.target.value)} placeholder="vol-name" aria-label="Active volunteer ID" maxLength={40} />
        </div>
      </div>
    </div>
  );
}
