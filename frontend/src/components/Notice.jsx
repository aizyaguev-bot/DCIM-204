// An inline result or error next to the control it is about (never window.alert). tone "error" is role="alert"; any
// other tone is role="status" (polite). Nothing is rendered without a message, so an empty notice is never announced.
export default function Notice({ tone = "status", className = "", children, ...rest }) {
  if (children == null || children === false || children === "") return null;
  const error = tone === "error";
  return <div role={error ? "alert" : "status"} aria-live={error ? "assertive" : "polite"} data-notice={tone}
    className={className} {...rest}>{children}</div>;
}
