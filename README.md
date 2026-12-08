# Operation Ghostwire

A classroom Morse code workshop and team radio game. Students use a USB ESP32-C3, keyboard, or on-screen keypad to transmit words. Intelligence agents scan virtual channels and decode rival transmissions. The game master runs the operation from a separate dashboard.

## Start locally

Use Node.js 22.12+ or Node.js 24 LTS on the host. From the project folder in PowerShell:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

Open [the game](http://localhost:3000/) or [the game master console](http://localhost:3000/admin). With zero configuration on localhost, the server prints a temporary game master password in its terminal. To set a stable password, copy `.env.example` to `.env` and edit `ADMIN_PASSWORD` before starting.

For live frontend and backend reloads run `npm.cmd run dev` and open [port 5173](http://localhost:5173/). Vite proxies HTTP and multiplayer traffic to port 3000. Update the proxy target in the Vite config if you change the backend port for development. Use the built app for the workshop to avoid game resets from development reloads.

## Run a workshop

1. Sign in at `/admin`. The defaults create three teams, channels 1–20, and ten-word missions with a 20-minute timer. Validate or edit settings before opening the lobby.
2. Open the lobby and distribute the four-digit team codes privately. Participants select **Mission** and enter their code. Each team gets one radio operator and can have multiple intelligence agents.
3. Start the operation. Operators enter a complete required word in Morse and click **Send Word**. Intelligence agents hear radio tones by default once the browser allows audio. Tuning a channel unlocks playback when the browser requires an interaction. Use **Mute audio** to listen silently.
4. **Pause operation** freezes the game timer, ciphertext visibility, and intelligence submission deadlines. **End game** publishes the results. **Reset operation** revokes old codes and returns players to the waiting screen.

Players can use **Back to team briefing** during play. **Release sender role** and **Leave decoder role** let them switch roles while staying on the team. **Leave team** signs them out as a participant and frees their role immediately. The Game Master can use **Back to home** and return to the active dashboard via **HQ console**.

Practice works independently once the page has loaded. Use Right Arrow for Dot, Left Arrow for Dash, Backspace to delete, and Enter to confirm a letter. The period and hyphen shortcuts and on-screen buttons still work. Use **Repeat speed** in Practice or Mission to set how quickly a held Dot or Dash repeats. The browser saves the preference. Delete and Confirm act once per press.

Dots and dashes play short and long tones. Confirm plays a soft tick. Deleting a symbol plays one low tone, and deleting a letter plays two descending tones.

## ESP32-C3 controller

Open [the workshop starter](firmware/starter/starter.ino) or [the complete reference sketch](firmware/reference/reference.ino). Install the **esp32 by Espressif Systems** board package in Arduino IDE. Choose your exact ESP32-C3 board, or **ESP32C3 Dev Module** when appropriate. Use a USB data cable.

| Control | GPIO in the sketches | Serial line |
| --- | ---: | --- |
| Dot paddle | 3 | `DOT` |
| Dash paddle | 4 | `DASH` |
| Delete | 5 | `DELETE` |
| Confirm letter | 6 | `CONFIRM` |

Wire each switch between the indicated GPIO and GND. The reference sketch checks the buttons every 25 ms and sends a new line only when the set of held buttons changes. For example, `BUTTONS DOT` means the dot button is down, and `BUTTONS` means all buttons are up. The starter shows just `DOT` so students can copy the pattern for the other buttons. Check your board pinout and adjust the pin numbers if needed. Avoid boot-strapping pins and pins in use by onboard peripherals or native USB.

ESP32 hold-to-repeat uses the current sketch's press and release messages. A held paddle leaves the other controls available.

On a native USB board, enable **USB CDC On Boot** when the option is available. For a USB-to-UART board, disable it and select the USB-to-UART port. Upload and verify both press and release lines in Serial Monitor at 115200 baud. **Close Serial Monitor before clicking Connect ESP32** in desktop Chrome or Edge. Select the port when prompted.

[Espressif USB CDC setup](https://docs.espressif.com/projects/arduino-esp32/en/latest/tutorials/cdc_dfu_flash.html#usb-cdc)

## Classroom hosting with HTTPS

On Render, use one Node.js Web Service for the app and its Socket.IO connection. Set the build command to `npm ci --include=dev && npm run build` and the start command to `npm start`. Set `NODE_ENV=production`, `HOST=0.0.0.0`, and a secret `ADMIN_PASSWORD` of at least 16 characters. Render supplies the port and the HTTPS origin for the default service URL. If you use a custom domain as the classroom URL, set `PUBLIC_ORIGIN` to that HTTPS origin.

Run one long-lived Node.js process. Every participant uses the same server URL and only needs a browser. Use an HTTPS certificate trusted by the student browsers for ESP32 access. Web Serial works on localhost, but it is unavailable from another machine over plain LAN HTTP.

Point an HTTPS reverse proxy at `127.0.0.1:3000` and forward both HTTP and WebSocket traffic. For example, with DNS and certificate issuance configured, use this Caddy site block:

```caddyfile
ghostwire.example.edu {
    reverse_proxy 127.0.0.1:3000
}
```

Set `NODE_ENV=production`, `PUBLIC_ORIGIN=https://ghostwire.example.edu` with no trailing slash, and an `ADMIN_PASSWORD` of at least 16 characters. Run `npm ci`, `npm run build`, and `npm start`. Production sends secure HTTP-only cookies. A keyboard-only rehearsal on a trusted LAN can use `HOST=0.0.0.0` in development mode and the host machine’s IP and port.

## Testing and rules

- `npm test` runs input, rule, and multiplayer integration tests.
- After building, `npm run test:browser` exercises installed Chrome and Edge in isolated browser profiles. Keyboard input simulates the controller.
- For a manual multiplayer rehearsal, use separate browser profiles or devices for the game master, operator, and opposing intelligence agent. Tabs in one browser profile share the same team.
- Both intelligence timers start when a word is transmitted. By default, ciphertext is visible for 10 seconds, and teams that caught it have 40 seconds total to submit. A caught transmission stays selectable after its ciphertext is hidden. The Game Master can adjust both timers in setup before opening the lobby.
- Each attacking team gets one guess per intercepted transmission. Select the intercepted message, click **Decode**, enter the decoded word, choose the team you think sent it, and click **Submit to HQ**. Both the team and the word must be correct to score. Distinct occurrences of a repeated word can each score. Compromise requires one opposing team to reach the threshold by itself. Completed missions close further intelligence claims.
- Sender reservations last roughly 15 seconds without a heartbeat. Completed words survive a handover. The local unfinished word clears on reconnect.
- **No database is required.** Sessions, scores, mission progress, and lobby configuration live in server memory. A server restart clears the operation. There is no permanent account or results archive. Rehearse on the actual workshop boards and classroom network before the event.

The homepage illustration comes from the supplied GhostWire event poster.
