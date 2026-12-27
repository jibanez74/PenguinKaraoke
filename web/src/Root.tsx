import { lazy, Suspense, type ReactNode } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { NotFoundPage } from "./components/NotFoundPage";
import { UpdateBanner } from "./components/UpdateBanner";
import { RoomsPage } from "./multi/RoomsPage";
import { About } from "./pages/About";
import { Welcome } from "./pages/Welcome";
import { usePath } from "./router";

const RoomPage = lazy(() => import("./multi/RoomPage").then((m) => ({ default: m.RoomPage })));
const LocalGame = lazy(() => import("./App"));
const Leaderboard = lazy(() => import("./pages/Leaderboard").then((m) => ({ default: m.Leaderboard })));

const PAGES: Record<string, () => ReactNode> = {
  "/": () => <Welcome />,
  "/index.html": () => <Welcome />,
  "/rooms": () => <RoomsPage />,
  "/about": () => <About />,
  "/leaderboard": () => <Leaderboard />,
  "/local": () => <LocalGame />,
};

export default function Root() {
  const path = usePath();
  const clean = path.length > 1 ? path.replace(/\/$/, "") : path;
  const room = /^\/room\/([a-z0-9]{4,12})$/.exec(clean);
  const page = room?.[1] ? <RoomPage key={room[1]} id={room[1]} /> : (PAGES[clean]?.() ?? <NotFoundPage />);
  return (
    <>
      <UpdateBanner />
      {/* A fresh boundary per page: moving to another page clears an error. */}
      <ErrorBoundary key={clean}>
        <Suspense fallback={<p className="visually-hidden" role="status">Loading…</p>}>{page}</Suspense>
      </ErrorBoundary>
    </>
  );
}
