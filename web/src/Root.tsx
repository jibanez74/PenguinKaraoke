import App from "./App";
import { Dashboard } from "./multi/Dashboard";
import { RoomPage } from "./multi/RoomPage";
import { usePath } from "./router";

/** Picks the page for the current path: dashboard, a room, or the one-device game. */
export default function Root() {
  const path = usePath();
  if (path === "/local" || path === "/local/") return <App />;
  const room = /^\/room\/([a-z0-9]{4,12})\/?$/.exec(path);
  if (room?.[1]) return <RoomPage key={room[1]} id={room[1]} />;
  return <Dashboard />;
}
