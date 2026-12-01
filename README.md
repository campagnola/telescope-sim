# Reflector Telescope Simulator

**[Open the simulator](https://campagnola.github.io/telescope-sim/)**

A browser simulation of Newtonian reflector optics and collimation. It shows what a given
telescope, eyepiece, sky and observer would see at the eyepiece, from the star test to planets,
galaxies and clusters, and what the scope looks like through a Cheshire/sight tube or a laser
collimator while you turn the collimation screws.

The models are built from published optics, atmospheric and vision theory, but **the results
have not been checked against real telescopes**. Treat the simulator as an illustration of the
theory, not as a measurement of any instrument.

## Features

- **Two telescopes side by side** (A/B slots): aperture, focal length, spherical, parabolic or
  any conic primary, secondary size, spider vanes, coma corrector.
- **Two optics models**: a classic third-order (Seidel) aberration model, and a ray-traced model
  that traces the starlight through the 3D tube geometry (spider, diagonal, primary at the pose
  its screws give it, mirror clips, drawtube).
- **Mirror figure errors**: astigmatism, pinched optics (trefoil), zones and turned edge.
- **Polychromatic diffraction PSF**, computed on the GPU by FFT of the pupil function.
- **Collimation**: Cheshire/sight tube and laser views ray traced through the same geometry,
  with draggable primary and secondary collimation knobs, and laser miscollimation.
- **Eyepieces**: a catalogue of real product lines with published specifications, plus design
  classes for edge astigmatism, lateral colour and distortion; the apparent field sets the view.
- **Focus**: through-focus star test, with focuser travel limits.
- **Sky and seeing**: light pollution / SQM sky brightness, extinction, Kolmogorov seeing that
  can be animated or time-averaged.
- **Targets**: single and double stars, star grids, random star fields, the Moon, Mars, Jupiter,
  Saturn, the Pleiades (every Gaia star to V 17, and the reflection nebula), M51, M81/M82, M104,
  and synthetic M13 and M11 clusters. Planet images taken through separate filters are converted
  to true colour.
- **Observer and display**: eye pupil and observer experience set the detection thresholds; the
  display is tone mapped so a feature is as visible on screen as it would be at the eyepiece.

Plain JavaScript ES modules and WebGL2, with no build step. To run locally, serve the folder
(`python serve.py`) and open it in a browser with WebGL2 and a GPU.

## Sources

Theory and data the simulator is built on:

- Visibility and detection thresholds: B. Crumey, "Human contrast threshold and astronomical
  visibility", *MNRAS* 442, 2600 (2014), with its fits to H. R. Blackwell, "Contrast thresholds
  of the human eye", *JOSA* 36, 624 (1946).
- Colour: C. Wyman, P.-P. Sloan and P. Shirley, "Simple analytic approximations to the CIE XYZ
  color matching functions", *JCGT* 2(2) (2013); star colour temperature from B−V after
  F. J. Ballesteros, "New insights into black bodies", *EPL* 97, 34008 (2012).
- Seeing: Kolmogorov turbulence and the Fried parameter (D. L. Fried, *JOSA* 56, 1372 (1966)).
- Star clusters: King (1962) surface density profile (I. King, *AJ* 67, 471); M13 structure and
  distance from W. E. Harris, catalog of parameters for Milky Way globular clusters (2010 edition).
- Planet colour: geometric albedos in U, B, V, Rc, Ic from A. Mallama, B. Krobusek and H. Pavlov,
  "Comprehensive wide-band magnitudes and albedos for the planets", *Icarus* 282, 19 (2017).
  Image encodings checked against the calibrated maps and Minnaert limb-darkening coefficients of
  the Hubble OPAL program (A. Simon et al., DOI 10.17909/T9G593). Mars geometry and magnitude from
  JPL Horizons.
- Pleiades stars: Gaia DR3 (Gaia Collaboration, *A&A* 674, A1 (2023)) through MAST, converted to
  Johnson V and B−V with the relations of M. Riello et al., "Gaia Early Data Release 3:
  photometric content and validation", *A&A* 649, A3 (2021), table C.2.
- Pleiades nebula: brightness and colour from H. M. Johnson, "Photoelectric photometry of diffuse
  galactic nebulae and Comet Arend-Roland", *PASP* 72, 10 (1960), tables III-IV; photographic
  plate response (IIIa-F characteristic curve) from I. N. Reid et al., "The Second Palomar Sky
  Survey", *PASP* 103, 661 (1991), table 1.
- Aberrations: standard third-order (Seidel) wavefront aberration theory of mirrors and
  Newtonian telescopes.

Images:

- Moon: NASA Scientific Visualization Studio, from Lunar Reconnaissance Orbiter data.
- Mars: Hubble WFPC2 frames of 27 August 2003 (program 10065, J. Bell), calibrated data from MAST.
- Jupiter: NASA, ESA, A. Simon (GSFC); Hubble Space Telescope, 2017.
- Saturn: NASA, ESA, E. Karkoschka (University of Arizona); Hubble Space Telescope, 2004.
- M51, M81/M82, M104: Sloan Digital Sky Survey DR16 (CC BY), retrieved through NASA SkyView.
- Pleiades nebula: Digitized Sky Survey, POSS-II red plate, retrieved through NASA SkyView. The
  Digitized Sky Surveys were produced at the Space Telescope Science Institute under U.S.
  Government grant NAG W-2166; the Second Palomar Observatory Sky Survey was made by the
  California Institute of Technology with funds from the National Science Foundation, the
  National Geographic Society, the Sloan Foundation, the Samuel Oschin Foundation and the Eastman
  Kodak Corporation.

Eyepiece specifications come from the manufacturers' pages and published reviews; each product
line in `js/eyepiece_catalog.js` lists its sources.

Written with [Claude Code](https://claude.com/claude-code).
