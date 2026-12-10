import type { ReactNode } from "react";
import { Icon } from "./Icon";

/** Header for the secondary screens: a back button to Today and a title. */
export function TopBar({ title, eyebrow, back = "#today", right }: { title: string; eyebrow?: string; back?: string; right?: ReactNode }) {
  return (
    <header className="topbar">
      <a className="icon-btn" href={back} aria-label="Back"><Icon name="back" /></a>
      <div className="titles">
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
      </div>
      {right}
    </header>
  );
}
