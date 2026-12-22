# P02 A requirement nobody covers

## Who
Development engineer for bike lights, 29, in a team of four. Keeps requirements in an Excel list and
sketches in Miro and draw.io. Has heard the words "systems engineering" but never did it. Curious, tries
things out, expects a canvas to behave like Miro.

## Goal
"I have four requirements for our new bike light: R1 visible from 200 m, R2 burns for 6 hours, R3 survives
rain, R4 weighs under 120 g. And three parts: the LED module takes care of R1, the battery takes care of R2,
the housing takes care of R3. I want that as a picture with lines between parts and requirements, and I want
the tool to point out by itself which requirement nobody takes care of, because next time there will be 60 of
them. I close the browser in the evening, so it must still be there when I open it again."

## Given
A fresh Symlit with its demo project, opened for the first time.

## Then
- A model holds four requirements, three parts and three relationships between them.
- Something in Symlit (a rule, a tag, Validate, a sheet) names R4 and only R4 as not covered.
- The model is still there after the tab was closed and opened again.
- The person understood the message without help.

## Covers
First run, element types and allowed relationships, drawing on the canvas, rules or Validate, saving.
