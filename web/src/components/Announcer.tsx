import { useAnnouncement } from "../announcer";

/** The app's polite live region; see announcer.ts. */
export function Announcer() {
  const message = useAnnouncement();
  return (
    <p role="status" className="visually-hidden">
      {message}
    </p>
  );
}
