// Wire the dot button between GPIO 3 and GND.
void setup() {
  Serial.begin(115200);
  pinMode(3, INPUT_PULLUP);
  // TODO: Set up the other three pins with pull-ups.
}

void loop() {
  int pressedPin = -1;

  if (digitalRead(3) == LOW) {
    Serial.println("DOT");
    pressedPin = 3;
  }

  // TODO: Add the other commands above and set pressedPin for each one.
  do {
    delay(25);
  } while (pressedPin != -1 && digitalRead(pressedPin) == LOW);
}
