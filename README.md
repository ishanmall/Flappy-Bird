# Flappy Bird 3D — Advanced Physics Edition

A 3D browser-based Flappy Bird game built with **Three.js**, featuring physics-based flight, procedural daylight visuals, dynamic obstacles, spinning hazards, and environmental wind effects.

## Overview

Flappy Bird 3D reimagines the classic obstacle-avoidance gameplay in a three-dimensional environment. Control a flying bird, navigate through pipe gaps, avoid increasingly challenging obstacles, and try to beat your highest score.

The game combines real-time 3D rendering with a custom physics simulation and progressive difficulty to create a challenging gameplay experience.

## Features

- **3D Environment:** Three.js-powered scene with a custom bird model, animated wings, daylight sky, procedural clouds, lighting, shadows, and ground.
- **Physics-Based Flight:** Gravity, aerodynamic drag, vertical velocity, and flap mechanics.
- **Fixed-Step Simulation:** 120 Hz physics updates with an RK4 numerical integration method.
- **Dynamic Obstacles:** Static, vertically oscillating, and breathing pipes with changing gaps.
- **Spinning Rotor Hazards:** Rotating obstacles that introduce additional collision challenges.
- **Wind Effects:** Updrafts and downdrafts that influence the bird's movement.
- **Progressive Difficulty:** Obstacle spacing, gap sizes, movement, and hazards become more challenging as the score increases.
- **Collision Detection:** Custom 3D collision calculations for pipes and rotor blades.
- **Score System:** Live score, best score, and difficulty tier display.
- **Persistent High Score:** Best score is saved locally in the browser.
- **Sound Effects:** Procedurally generated audio using the Web Audio API.
- **Responsive Gameplay:** Supports desktop and mobile screen layouts.

## Gameplay

1. Start the game using the Play button.
2. Tap, click, or press a supported keyboard key to make the bird fly upward.
3. Release between flaps and manage the bird's vertical movement.
4. Pass through pipe gaps without touching obstacles.
5. Watch out for moving pipes, spinning rotors, and wind gusts.
6. Earn points by passing obstacles and try to achieve a new high score.

## Controls

| Input | Action |
|---|---|
| Mouse Click | Flap |
| Screen Tap | Flap |
| Space | Flap |
| Arrow Up | Flap |
| W | Flap |
| Play Button | Start or restart |

## Difficulty System

The game uses a progressive difficulty model based on the current score.

As the score increases:
- Pipe gaps become narrower.
- Forward movement speed increases.
- Oscillating pipes become more common.
- Breathing pipe obstacles are introduced.
- Spinning rotor and wind hazards appear.

The difficulty system is designed to make later gameplay progressively more demanding.

## Physics and Technical Implementation

The game implements a custom vertical flight simulation with:

- Gravitational acceleration.
- Linear and quadratic aerodynamic drag.
- Controlled flap velocity.
- Terminal velocity limits.
- RK4 integration for vertical movement.
- Fixed timestep physics updates.
- Smoothed bird rotation and camera movement.
- Custom collision detection for 3D obstacles.

Obstacle objects are reused through a pooling system to reduce unnecessary runtime object creation.

## Technologies Used

- **HTML5** — Game structure
- **CSS3** — Interface and responsive layout
- **JavaScript (ES Modules)** — Gameplay and simulation logic
- **Three.js** — 3D graphics and rendering
- **GLSL Shaders** — Procedural sky, clouds, pipe materials, and wind effects
- **Web Audio API** — Sound generation
- **Firebase Hosting** — Web deployment configuration

## Run Locally

1. Clone the repository:

   ```bash
   git clone https://github.com/ishanmall/Flappy-Bird.git
   ```

2. Open the project folder:

   ```bash
   cd Flappy-Bird
   ```

3. Serve the `public` directory using a local HTTP server.

4. Open the local server URL in a modern browser.

The project uses JavaScript ES modules and imports Three.js from a CDN, so an internet connection is required.

## Developer

**Ishan Mall**

- GitHub: https://github.com/ishanmall
- Portfolio: https://portfolio-b1973.web.app/

---

**Flappy Bird 3D — Advanced Physics Edition**  
A 3D browser game combining classic arcade gameplay, real-time graphics, and custom physics simulation.
