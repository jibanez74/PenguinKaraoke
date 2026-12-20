import { useAnnouncement } from "../announcer";

export function Announcer() {
  const message = useAnnouncement();
  return (
    <p role="status" className="visually-hidden">
      {message}
    </p>
  );
}
