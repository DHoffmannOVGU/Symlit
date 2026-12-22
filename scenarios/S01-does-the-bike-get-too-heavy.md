# S01 Does the bike get too heavy?

## Who
Mechanical engineer at a small bicycle maker. Works in CAD and Excel. Skips tutorials and starts with an empty page.

## Goal
"Our e-bike must stay under 25 kg. I know the weights of the frame, the battery, the motor and so on. I want to see what the bike is made of and what it weighs in total, and I want to be told when it gets too heavy. If I swap the battery, the total should follow."

## Given
A fresh Symlit. Nothing has been set up for this person.

## Then
- The bike and its parts are on screen, and one can see which part belongs to the bike.
- The total weight is worked out by Symlit, with its unit, and follows when a part changes.
- A bike above 25 kg is pointed out; one below is not, and nothing else is reported.
- The person did not need the documentation.

## Covers
Model without a metamodel, attributes with units, Related Formula, relationship kinds, model rules, Validate. #487 #495 #496
