// Wire each button between its GPIO and GND.
void setup() {
  Serial.begin(115200);
  pinMode(3, INPUT_PULLUP);  // DOT
  pinMode(4, INPUT_PULLUP);  // DASH
  pinMode(5, INPUT_PULLUP);  // DELETE
  pinMode(6, INPUT_PULLUP);  // CONFIRM
}

void loop() {
  int pressedPin = -1;

  if (digitalRead(3) == LOW) {
    Serial.println("DOT");
    pressedPin = 3;
  } else if (digitalRead(4) == LOW) {
    Serial.println("DASH");
    pressedPin = 4;
  } else if (digitalRead(5) == LOW) {
    Serial.println("DELETE");
    pressedPin = 5;
  } else if (digitalRead(6) == LOW) {
    Serial.println("CONFIRM");
    pressedPin = 6;
  }

  // Wait for the button we printed to be released.
  do {
    delay(25);
  } while (pressedPin != -1 && digitalRead(pressedPin) == LOW);
}
