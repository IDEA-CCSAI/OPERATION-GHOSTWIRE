// Wire the dot button between GPIO 3 and GND.
String lastButtons;

void setup() {
  Serial.begin(115200);
  pinMode(3, INPUT_PULLUP);
  // TODO: Set up the other three pins with pull-ups.
}

void loop() {
  String buttons;

  if (digitalRead(3) == LOW) {
    buttons += " DOT";
  }

  // TODO: Copy the DOT block for the other three buttons.
  if (buttons != lastButtons) {
    Serial.print("BUTTONS");
    Serial.println(buttons);
    lastButtons = buttons;
  }

  delay(25);
}
