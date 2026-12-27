# Fitness: choosing and editing places, 27 December 2026

- Where do you train? only chooses. Edit places lists the family places, Gym and Home, and opens one place's equipment.
- Gym and Home keep their own equipment. An older setup becomes Gym when it has machines, Home otherwise. The plan changes only when the place trained at changes.
- A place without equipment asks for it once, after it is chosen.
- Selected cards keep their whole glow in the places and the equipment list. On a phone on its side the buttons no longer cover the content.

Checks: `tests/fitness_places.cjs` on four emulated profiles, the other Fitness suites, core checks (`FitnessFamilyChecks`), `tests/test_fitness_profile.py`. Rendered in Hungarian at 360 x 640, 750 x 342 and 844 x 390.

Test hosts started side by side now get a data folder each; they had sent each other's unsent changes.

Remaining: a real phone and a real Mac, the light theme, motion.
