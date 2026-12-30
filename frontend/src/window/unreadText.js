// What the pages read beside the devices, as a person calls it: for their note when some of it could not be read.
export const LISTS = { locations: "servers and their places", monitoring: "ping monitors", owners: "owners", rackItems: "units", switches: "switch ports", chillers: "cooling units",
  shelves: "storage shelves", rackOrder: "the order of servers that share a floor",
  assigned: "which servers are assigned", use: "who uses the servers over SSH", images: "PXE images" };
const COMMON = Object.keys(LISTS).filter(name => !["use", "images"].includes(name));      // the Lab page alone shows who uses a server and what is on it

// "Could not be read: owners, units (Failed to fetch). What is shown of them may be old or missing."; "" when all was read.
// of: the lists the page shows; without it all but the SSH use.
export function unreadText(errors, of = COMMON) {
  const missed = of.filter(name => errors?.[name]);
  return missed.length ? `Could not be read: ${missed.map(name => LISTS[name]).join(", ")} (${errors[missed[0]]}). What is shown of them may be old or missing.` : "";
}
