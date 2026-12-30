/** A number of points. Screen readers also hear "points", which sighted players get from where it is. */
export function Score({ points }: { points: number }) {
  return (
    <>
      {points}
      <span className="visually-hidden"> {points === 1 ? "point" : "points"}</span>
    </>
  );
}
