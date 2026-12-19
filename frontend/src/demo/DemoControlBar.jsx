import "./demo.css";

const DEMO_TABS = [["volunteer", "Volunteer Dispatch"], ["host", "Host Portal"], ["arena", "Concurrency Arena"]];
const VOLUNTEER_ACCOUNTS = ["vol-priya", "vol-rohan", "vol-aarav"];

export default function DemoControlBar({ activeTab, onSelectTab, volunteerId, onChangeVolunteerId, switching = false }) {
  const isHostActive = activeTab === "host";
  return (
    <div className="demo-bar" role="region" aria-label="Demo controls">
      <div className="demo-bar__inner">
        <nav className="demo-tabs" aria-label="Workspace views">
          {DEMO_TABS.map(([id, label]) => (
            <button key={id} type="button" className={`demo-tab${activeTab === id ? " demo-tab--active" : ""}`} onClick={() => onSelectTab(id)} disabled={switching} aria-current={activeTab === id ? "page" : undefined}>
              {label}
            </button>
          ))}
        </nav>

        <div className="volunteer-picker">
          <span className="volunteer-picker__label">{switching ? "Switching JWT..." : isHostActive ? "Host JWT" : "Volunteer JWT"}</span>
          {isHostActive ? (
            <span className="volunteer-pill volunteer-pill--active">demo-host</span>
          ) : (
            <div className="volunteer-picker__presets" role="group" aria-label="Demo Cognito volunteer accounts">
              {VOLUNTEER_ACCOUNTS.map((acct) => (
                <button key={acct} type="button" className={`volunteer-pill${volunteerId === acct ? " volunteer-pill--active" : ""}`} onClick={() => onChangeVolunteerId(acct)} disabled={switching}>
                  {acct}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
