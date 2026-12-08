// Wire each button between its GPIO and GND.
String lastButtons;

void setup() {
  Serial.begin(115200);
  pinMode(3, INPUT_PULLUP);  // DOT
  pinMode(4, INPUT_PULLUP);  // DASH
  pinMode(5, INPUT_PULLUP);  // DELETE
  pinMode(6, INPUT_PULLUP);  // CONFIRM
}

void loop() {
  String buttons;

  if (digitalRead(3) == LOW) {
    buttons += " DOT";
  }
  if (digitalRead(4) == LOW) {
    buttons += " DASH";
  }
  if (digitalRead(5) == LOW) {
    buttons += " DELETE";
  }
  if (digitalRead(6) == LOW) {
    buttons += " CONFIRM";
  }

  if (buttons != lastButtons) {
    Serial.print("BUTTONS");
    Serial.println(buttons);
    lastButtons = buttons;
  }

  delay(25);
}
