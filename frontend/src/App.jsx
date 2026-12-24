
import { useState, useEffect } from "react";

function App() {
    const [message, setMessage] = useState("Connecting to backend...");
    const [connected, setConnected] = useState(false);

    useEffect(() => {
        fetch("/api/health")
            .then((response) => {
                if (!response.ok) {
                    throw new Error("Backend request failed");
                }

                return response.json();
            })
            .then((data) => {
                setMessage(data.message);
                setConnected(data.status === "success");
            })
            .catch((error) => {
                console.error(error);
                setMessage("Unable to connect to backend");
                setConnected(false);
            });
    }, []);

    return (
        <div style={{ padding: "40px", fontFamily: "Arial" }}>
            <h1>Dosely</h1>

            <h2>System Connection Test</h2>

            <p style={{ color: connected ? "green" : "red" }}>
                {message}
            </p>
        </div>
    );
}

export default App;
