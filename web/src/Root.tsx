import { lazy, Suspense } from "react";
import { UpdateBanner } from "./components/UpdateBanner";
import { Dashboard } from "./multi/Dashboard";
import { usePath } from "./router";

// The dashboard (the prerendered home page) ships in the main bundle; the room
// screens and the one-device game load when someone opens them.
const RoomPage = lazy(() => import("./multi/RoomPage").then((m) => ({ default: m.RoomPage })));
const LocalGame = lazy(() => import("./App"));

/** Picks the page for the current path: dashboard, a room, or the one-device game. */
export default function Root() {
  const path = usePath();
  const room = /^\/room\/([a-z0-9]{4,12})\/?$/.exec(path);
  const page = path === "/local" || path === "/local/" ? <LocalGame /> : room?.[1] ? <RoomPage key={room[1]} id={room[1]} /> : null;
  return (
    <>
      <UpdateBanner />
      {page ? <Suspense fallback={<p className="visually-hidden" role="status">Loading…</p>}>{page}</Suspense> : <Dashboard />}
    </>
  );
}
