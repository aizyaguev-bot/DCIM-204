// The KVM console inside the page.
import InlineKvmConsole from "../components/InlineKvmConsole.jsx";
export default function ConsolePane({ console, onClose }) { return <InlineKvmConsole console={console} onClose={onClose}/>; }
