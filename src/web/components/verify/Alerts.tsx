/** What limits the answer stays at the top of the rail, above the result. */
export function Alerts({ alerts }: { readonly alerts: readonly string[] }) {
  if (alerts.length === 0) return null;
  return (
    <div id="alerts" className="alerts" role="status">
      {alerts.map((alert) => (
        <p key={alert}>{alert}</p>
      ))}
    </div>
  );
}
