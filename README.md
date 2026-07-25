# Bitcoin Fee Weather

Full-screen weather scene driven by live Bitcoin network fees.  
Sky, clouds, rain density, sound, and lightning follow the fee rate.  
The sun’s horizontal position tracks blocks remaining until the next halving.

Sunny days (low fees) bring birds and a fading sun; rising fees build rain into storms with thunder.

## Open

Double-click `index.html`, then **tap once** to start rain and sound.

> Prefer a local server if `file://` blocks fee API or audio:  
> `npx serve .` from this folder.

## Intensity

| Fee (sat/vB) | Effect |
|-------------:|--------|
| &lt; 10 | Sunny sky, sun, bird chirps (no rain) |
| 10 | Light rain (same as the old 1 sat/vB baseline) |
| 10 → 100 | Builds to max storm (old 1→100 curve remapped) |
| 100+ | Max rain / electrical storm + thunder (same ceiling) |

Lightning starts near the top of the 10–100 ramp (same relative point as the old ~80 sat/vB threshold).

## Thunder samples

Real SFX from [Mixkit free thunder library](https://mixkit.co/free-sound-effects/thunder/)  
(Mixkit License — free for projects). Stored in `sounds/`:

- fast-thunder-impact  
- big-thunder-rumble  
- strong-close-thunder  
- cinematic-impact-thunder  
- thunder-deep-rumble  
- cinematic-thunder-hit  
- distant-thunder-explosion  
- distant-thunder  
- close-explosion-thunder  

Each lightning flash picks a **random** sample (avoids immediate repeats).

## Sky nature ambience (sunny days, fee &lt; 10)

Continuous Mixkit nature beds (birds + soft wind) loop and **crossfade** — never cut mid-clip.  
Short accent chirps play only in full. Mixkit License.

**Ambient beds:** morning birds, forest birds, garden morning, spring forest, windy forest, European forest, forest loop, etc.  
**Wind layer:** soft wind blowing under the birds.  
**Accents:** occasional short chirps that finish completely.

## Controls

- **Fee sim** (top-left): override live fees  
- **Mute** (bottom-right)
