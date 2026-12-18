import "./demo.css";

const DEMO_TABS = [
  { id: "volunteer", label: "Volunteer Dispatch" },
  { id: "host", label: "Host Portal" },
  { id: "arena", label: "Concurrency Arena" },
];
const VOLUNTEER_PRESETS = ["vol-priya", "vol-rohan", "vol-aarav"];

export default function DemoControlBar({
  activeTab,
  onSelectTab,
  volunteerId,
  onChangeVolunteerId,
}) {
  return (
    <div className="demo-bar" role="region" aria-label="Demo controls">
      <div className="demo-bar__inner">
        <nav className="demo-tabs" aria-label="Workspace views">
          {DEMO_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`demo-tab${activeTab === tab.id ? " demo-tab--active" : ""}`}
              onClick={() => onSelectTab(tab.id)}
              aria-current={activeTab === tab.id ? "page" : undefined}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="volunteer-picker">
          <span className="volunteer-picker__label">Volunteer</span>
          <div className="volunteer-picker__presets" role="group" aria-label="Volunteer presets">
            {VOLUNTEER_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`volunteer-pill${volunteerId === preset ? " volunteer-pill--active" : ""}`}
                onClick={() => onChangeVolunteerId(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="volunteer-picker__input"
            value={volunteerId}
            onChange={(e) => onChangeVolunteerId(e.target.value)}
            placeholder="vol-name"
            aria-label="Active volunteer ID"
            maxLength={40}
          />
        </div>
      </div>
    </div>
  );
}
