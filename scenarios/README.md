# Scenarios

One file per scenario: a person, what they want, and how we can tell that they got it. The same
file serves three uses.

| Use | Reads | Adds |
| --- | --- | --- |
| A tester who does not know Symlit | Who, Goal, Given | tries it in the real app |
| The observer of that tester | everything | where the tester hesitated, guessed wrong or gave up |
| A browser test or a guided tutorial | everything | the way through the app, step by step |

The file is named `<id>.md` and has five headings:

- **Who:** the person, and what they know and do not know.
- **Goal:** what they want, in their own words. No Symlit terms.
- **Given:** what is there at the start, with the figures needed.
- **Then:** outcomes that can be checked in the model or on screen.
- **Covers:** the features on the way. Not shown to the tester.

There is no "When". The way through the app is what a tester has to find, so it does not belong
here. Tests and tutorials supply it and name the scenario's id.
