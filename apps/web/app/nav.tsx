"use client";

import type { ReactNode } from "react";
import { Avatar, BellIcon, ChatsIcon, ClipboardIcon, DevicesIcon, LinkIcon, Logo, QrIcon, SettingsIcon } from "./ui";

/** Which list the left column shows, like WhatsApp's Chats / Settings tabs. */
export type Panel = "chats" | "devices" | "clipboard" | "alerts" | "settings";

interface NavProps {
  panel: Panel;
  unread: number;
  /** New in the Alerts tab. */
  alerts: number;
  selfName?: string;
  selfId?: string;
  onPanel: (panel: Panel) => void;
  onInvite: () => void;
}

/** The narrow icon strip on the far left of WhatsApp Web. Computers only. */
export function Rail({ panel, unread, alerts, selfName, selfId, inviting, sharing = false, onPanel, onInvite, onShareLinks, onHome, vpnPutAway, onShowVpn }: NavProps & {
  /** The QR code screen is open. */
  inviting: boolean;
  /** The Share links screen is open. */
  sharing?: boolean;
  /** Opens Share links: this computer's own window only. */
  onShareLinks?: () => void;
  /** The mark: from anywhere, back to the welcome screen with Chats selected. */
  onHome: () => void;
  /** A VPN is on and its banner has been put away: the mark carries the warning instead. */
  vpnPutAway?: boolean;
  /** Pressing the warning mark brings the banner back. */
  onShowVpn?: () => void;
}) {
  return (
    <nav
      aria-label="AirVite"
      className="hidden w-[72px] shrink-0 flex-col items-center gap-2 bg-bar py-4 md:flex"
    >
      {/* The mark, so the app is recognisable at a glance. Pressing it goes home: the welcome screen, Chats selected.
          While a VPN is on and its banner has been put away, the mark turns red and shakes now and then instead,
          and pressing it brings the banner back rather than going home. */}
      <button
        onClick={vpnPutAway ? onShowVpn : onHome}
        aria-label={vpnPutAway ? "A VPN is on" : "Home"}
        title={vpnPutAway ? "A VPN is on — devices may not find each other" : "AirVite"}
        className={`mb-3 flex size-11 items-center justify-center ${vpnPutAway ? "logo-warning text-danger" : "text-accent"}`}
      >
        <Logo size={34} animated={vpnPutAway} />
      </button>
      <RailButton label="Chats" active={!inviting && !sharing && panel === "chats"} onClick={() => onPanel("chats")} badge={unread}>
        <ChatsIcon bold={panel === "chats"} />
      </RailButton>
      <RailButton label="Devices" active={!inviting && !sharing && panel === "devices"} onClick={() => onPanel("devices")}>
        <DevicesIcon bold={panel === "devices"} />
      </RailButton>
      <RailButton label="Clipboard" active={!inviting && !sharing && panel === "clipboard"} onClick={() => onPanel("clipboard")}>
        <ClipboardIcon bold={panel === "clipboard"} />
      </RailButton>
      <RailButton label="Notifications" active={!inviting && !sharing && panel === "alerts"} onClick={() => onPanel("alerts")} badge={alerts}>
        <BellIcon bold={panel === "alerts"} />
      </RailButton>
      <RailButton label="Invite a guest: show QR code" active={inviting} onClick={onInvite}>
        <QrIcon />
      </RailButton>
      {onShareLinks && (
        <RailButton label="Share links" active={sharing} onClick={onShareLinks}>
          <LinkIcon size={24} />
        </RailButton>
      )}
      <span className="flex-1" />
      {/* Your avatar opens Settings, like WhatsApp Web's profile picture. */}
      <button
        onClick={() => onPanel("settings")}
        aria-current={panel === "settings" ? "page" : undefined}
        className={`group relative flex size-11 items-center justify-center rounded-2xl transition-colors ${panel === "settings" ? "bg-chip-on" : "hover:bg-hover"}`}
        aria-label={`You are ${selfName ?? "joining"}. Open settings`}
        title={selfName}
      >
        <span className="flex transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-110">
          <Avatar name={selfName ?? "?"} seed={selfId} />
        </span>
      </button>
    </nav>
  );
}

function RailButton({
  label,
  active = false,
  badge = 0,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  badge?: number;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={badge ? `${label}, ${badge} unread` : label}
      aria-current={active ? "page" : undefined}
      title={label}
      className={`group relative flex size-11 items-center justify-center rounded-2xl transition-colors active:scale-95 ${
        active ? "bg-chip-on text-chip-on-ink" : "text-muted hover:bg-hover hover:text-foreground"
      }`}
    >
      {/* A flat marker on the rail's edge shows where you are. */}
      {active && <span aria-hidden className="absolute -left-3.5 h-5 w-1 rounded-r-full bg-accent-fill" />}
      <span className="flex transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-[1.18]">{children}</span>
      {badge > 0 && (
        <span className="absolute -right-1 -top-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-lg bg-accent-fill px-1 text-[10px] font-semibold tabular-nums text-white">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </button>
  );
}

/** WhatsApp's bottom tab bar on phones. */
export function BottomTabs({ panel, unread, alerts, onPanel }: Pick<NavProps, "panel" | "unread" | "alerts" | "onPanel">) {
  const tabs: { id: Panel; label: string; icon: (bold: boolean) => ReactNode }[] = [
    { id: "chats", label: "Chats", icon: (bold) => <ChatsIcon bold={bold} /> },
    { id: "devices", label: "Devices", icon: (bold) => <DevicesIcon bold={bold} /> },
    { id: "clipboard", label: "Clipboard", icon: (bold) => <ClipboardIcon bold={bold} /> },
    { id: "alerts", label: "Notifications", icon: (bold) => <BellIcon bold={bold} /> },
    { id: "settings", label: "Settings", icon: (bold) => <SettingsIcon bold={bold} /> },
  ];
  return (
    <nav
      aria-label="AirVite"
      className="grid shrink-0 grid-cols-5 bg-panel pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onPanel(t.id)}
          aria-current={panel === t.id ? "page" : undefined}
          className="group flex flex-col items-center gap-1 pb-2 pt-2.5 text-[12px] font-medium"
        >
          <span
            className={`relative flex h-8 w-16 items-center justify-center rounded-2xl transition-colors ${
              panel === t.id ? "bg-chip-on text-chip-on-ink" : "text-muted"
            }`}
          >
            <span className="flex transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-[1.18] group-active:scale-90">{t.icon(panel === t.id)}</span>
            {(t.id === "chats" ? unread : t.id === "alerts" ? alerts : 0) > 0 && (
              <span className="absolute -top-1 right-2 flex h-4.5 min-w-4.5 items-center justify-center rounded-lg bg-accent-fill px-1 text-[10px] font-semibold tabular-nums text-white">
                {(() => {
                  const n = t.id === "chats" ? unread : alerts;
                  return n > 99 ? "99+" : n;
                })()}
              </span>
            )}
          </span>
          <span className={panel === t.id ? "text-foreground" : "text-muted"}>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}
