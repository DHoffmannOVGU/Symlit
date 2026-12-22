# S02 Values from a datasheet

## Who
Technician in Germany with a computer set to English. Types numbers all day, the way they are printed: 3,2 kg and 1.200,50 €.

## Goal
"I have the datasheet of a pump here: 3,2 kg, 0,75 kW, 1.200,50 €. I want to enter these three values and be sure that what I see is what is on the paper."

## Given
A model that has one element for the pump.

## Then
- The three values stand there as on the datasheet, each with the right unit.
- Where Symlit cannot tell what is meant, it asks or says so. It never keeps another number.

## Covers
Number fields, unit picker, pasting. #483 #484
