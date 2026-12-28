# Finly design kit

Start with Finly-Design-Spec.md; use the assets and token file as the implementation inputs, and visual references as the target appearance. Open Finly-Interactive-Prototype.html locally in a browser to explore screens (click the phone, tabs, chart ranges/points and theme selector). There are no network requests or real account data; the prototype is not the actual app.

## File map
- assets/: production-ready icon master, iOS icon PNG, transparent splash mark, mark and wordmark SVGs.
- theme-tokens.json: proposed semantic colors, spacing, corners, text sizes.
- reference/: light/dark PNG boards, corresponding SVG boards, individual SVG screens.
- Finly-Design-Spec.md: coding-agent brief, behavior requirements, safety/accuracy rules and increments.
- Finly-Interactive-Prototype.html: interactive reference, simulated actions only.

## Suggested workflow
Extract this kit outside the Git repository or into a documentation directory (avoid bundling mock data in the app). Review the assets/screens first. Give the design spec and asset paths to Codex after the production-data cleanup is complete. Preserve existing application identity and backend integration; apply increment 13.2 before 13.3/13.4. The design includes fictional figures; do not use them in real screens. Verify installed native build, theme and auth on the physical iPhone.

App design for Pranav's personal use. The visible tab label “Activity” and SF Pro native system font are design recommendations, not changes to existing routing.
