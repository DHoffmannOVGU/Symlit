# S03 Does the tank run dry?

## Who
Operator of a village water supply. Knows flows and tank sizes by heart, has never simulated anything.

## Goal
"Our tank holds 20 m³ in the evening. The pump gives 10 m³ an hour and the village takes 12. Does the tank run dry before the morning, and when? And what if I turn the pump up to 14?"

## Given
A model of the tank with its pump and its consumption as numbers. For a tester who builds it alone: a fresh Symlit.

## Then
- The person can say when the tank is empty: after 10 hours.
- A curve or a table shows the level hour by hour.
- With the pump at 14 every place that shows the level shows the new one.

## Covers
Stock attributes, balance spaces with a time span, curves. #485
