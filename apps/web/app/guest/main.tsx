// The guest page's entry: the theme as layout.tsx sets it (the device's light or dark, as it changes), then the page:
// a share link's (viewer mode, `#s=` in the address) or the guest's chat.
import { createRoot } from "react-dom/client";
import { connect } from "./connection";
import { GuestApp } from "./guest-app";
import { ShareView } from "./share-view";

const root = document.documentElement;
const dark = matchMedia("(prefers-color-scheme: dark)");
const conn = connect();
// A share link is always dark, like the website that leads to it.
const theme = () => root.classList.toggle("dark", !!conn.state().view || dark.matches);
theme();
dark.addEventListener("change", theme);

createRoot(document.getElementById("root")!).render(conn.state().view ? <ShareView conn={conn} /> : <GuestApp conn={conn} />);
