'use strict';
// Skin data, ported value for value from DisplaySkin.kt, MeterSkin.kt and SpectrumPalette.kt.
// Colours are 0xAARRGGBB integers exactly as in the Android source.

const GNG_SKINS = (() => {
  const L = (rampColors, rampStops, segments, gapFraction, barFraction, unlitAlpha, peakMix, peakAlpha) =>
    ({ rampColors, rampStops, segments, gapFraction, barFraction, unlitAlpha, peakMix, peakAlpha });

  const stage = (background, artFraction, title, artist, album, status, artPlaceholder, spectrumTop = 0.705) =>
    ({ background, bandLift: 0, artFraction, title, artist, album, status, artPlaceholder, spectrumTop });

  const meter = (bezel, housing, housingEdge, faceCenter, faceMid, faceEdge, ink, labelInk, redInk, needle, ladder = null) =>
    ({ bezel, housing, housingEdge, faceCenter, faceMid, faceEdge, ink, labelInk, redInk, needle, ladder });

  const pal = (barColors, barStops, peak, peakAlpha, baseline, progress, led = null) =>
    ({ barColors, barStops, peak, peakAlpha, baseline, progress, led });

  return [
    {
      name: 'Blue Reference',
      meter: meter(0.022, 0xFF08101C, 0xFF1A2A40, 0xFF86E8F9, 0xFF68DDF4, 0xFF4CCDEC, 0xFF081B38, 0xFF081B38, 0xFFB3141C, 0xFF081B38),
      palette: pal([0xFF8FF0FF, 0xFF3FB6F2, 0xFF2F6FDB, 0xFF4B3CA8], [0, 0.30, 0.66, 1], 0xFFD6F6FF, 0xD8, 0x403FB6F2, 0xFF3FB6F2),
      stage: stage(0xFF050810, 0.33, 0xFFF2F8FF, 0xFFC3D9EA, 0xFF93ADC4, 0xFF7A8FA6, 0xFF111823),
    },
    {
      name: 'Warm Pioneer',
      meter: meter(0.022, 0xFF150E08, 0xFF6B5030, 0xFFFFECC6, 0xFFF5DAA2, 0xFFE2C07C, 0xFF2A1708, 0xFF2A1708, 0xFFB3141C, 0xFF2A1708),
      palette: pal([0xFFFFD45C, 0xFFFFA52E, 0xFFE8501C, 0xFF9C1D12], [0, 0.34, 0.68, 1], 0xFFFFE9B8, 0xD0, 0x40FFB349, 0xFFFFB349),
      stage: stage(0xFF0B0805, 0.33, 0xFFFFF3DC, 0xFFE6CFA6, 0xFFBFA57A, 0xFF9A8460, 0xFF1A130C),
    },
    {
      name: 'Jade Receiver',
      meter: meter(0.022, 0xFF1A1C1B, 0xFF3C403E, 0xFFCDEFD8, 0xFF8FC4A4, 0xFF4E8566, 0xFF0A110D, 0xFF0A110D, 0xFF9E1218, 0xFF0A110D),
      palette: pal([0xFF7FDDB0, 0xFF3FAF80, 0xFF237A58, 0xFF123F2E], [0, 0.30, 0.66, 1], 0xFFD8F7E4, 0xD8, 0x403FAF80, 0xFF3FAF80),
      stage: stage(0xFF080B09, 0.33, 0xFFF6F1E2, 0xFFDAD3BF, 0xFFB0AA96, 0xFF8C8A7A, 0xFF151A17),
    },
    {
      name: 'Studio Console',
      meter: meter(0.022, 0xFF16181B, 0xFF2E3238, 0xFF16181B, 0xFF16181B, 0xFF16181B, 0xFFCFCCDA, 0xFFCFCCDA, 0xFFFF3B3B, 0xFFCFCCDA,
        { panel: 0xFF16181B, panelEdge: 0xFF2E3238, label: 0xFFCFCCDA, green: 0xFF2BE37A, amber: 0xFFFFB020, red: 0xFFFF3B3B, unlitAlpha: 0x26 }),
      palette: pal([0xFFFF6A5E, 0xFF2BE37A, 0xFF2F6BFF, 0xFF8A3DFF], [0, 0.34, 0.68, 1], 0xFFFFFFFF, 0xE0, 0x4018D8F0, 0xFF18D8F0,
        L([0xFF8A3DFF, 0xFF2F6BFF, 0xFF18D8F0, 0xFF2BE37A, 0xFFFFB020, 0xFFFF5A55], [0, 0.20, 0.42, 0.60, 0.80, 1], 20, 0.30, 0.62, 0x24, 0.45, 0xFF)),
      stage: stage(0xFF0A0B0E, 0.30, 0xFFF6F4FA, 0xFFD2CEE2, 0xFFA29EBA, 0xFF8581A0, 0xFF14161A, 0.655),
    },
    {
      name: 'Black & White',
      meter: meter(0.034, 0xFF000000, 0xFFF2F2F2, 0xFF0C0C0C, 0xFF060606, 0xFF000000, 0xFFF5F5F5, 0xFFF5F5F5, 0xFFFFFFFF, 0xFFFFFFFF),
      palette: pal([0xFFFFFFFF, 0xFFE6E6E6, 0xFFC8C8C8, 0xFFA0A0A0], [0, 0.34, 0.68, 1], 0xFFFFFFFF, 0xF0, 0x40FFFFFF, 0xFFFFFFFF,
        L([0xFFBEBEBE, 0xFFE0E0E0, 0xFFFFFFFF], [0, 0.5, 1], 20, 0.30, 0.62, 0x1C, 1, 0xFF)),
      stage: stage(0xFF000000, 0.31, 0xFFFFFFFF, 0xFFD9D9D9, 0xFFA8A8A8, 0xFF8C8C8C, 0xFF121212, 0.68),
    },
    {
      name: 'Dark Kenwood',
      meter: meter(0.026, 0xFF0B0B0C, 0xFFB9BDC4, 0xFF2A1A08, 0xFF1A1006, 0xFF0C0703, 0xFFFFB347, 0xFFFFB347, 0xFFFF5A3C, 0xFFFFC266),
      palette: pal([0xFF9BF0FF, 0xFF45D3F0, 0xFF2A8FB8, 0xFF16566F], [0, 0.30, 0.66, 1], 0xFFFFB347, 0xE8, 0x4045D3F0, 0xFFFFB347,
        L([0xFF1E7FA6, 0xFF45D3F0, 0xFF9BF0FF], [0, 0.55, 1], 26, 0.34, 0.70, 0x1E, 0, 0xFF)),
      stage: stage(0xFF050607, 0.32, 0xFFF4F8FA, 0xFFC4D6DE, 0xFF93A9B3, 0xFF7B8E98, 0xFF11161A),
    },
    {
      name: 'Sansui Phosphor',
      meter: meter(0.024, 0xFF0A0D0B, 0xFF46584B, 0xFF0F2A18, 0xFF081A0F, 0xFF040C07, 0xFF7CFFA0, 0xFF7CFFA0, 0xFFFF6A5A, 0xFFC4FFD4),
      palette: pal([0xFFB8FFCB, 0xFF5CE88A, 0xFF2BA85A, 0xFF145A30], [0, 0.30, 0.66, 1], 0xFFE2FFEA, 0xE8, 0x405CE88A, 0xFF5CE88A,
        L([0xFF2BA85A, 0xFF5CE88A, 0xFFB8FFCB], [0, 0.55, 1], 16, 0.26, 0.78, 0x1E, 0.6, 0xFF)),
      stage: stage(0xFF040806, 0.32, 0xFFEAFCEF, 0xFFB9DCC5, 0xFF8AAE98, 0xFF6F9080, 0xFF0E1511),
    },
    {
      name: 'Marantz Night',
      meter: meter(0.024, 0xFF05080A, 0xFF33444F, 0xFF0A1014, 0xFF05080A, 0xFF020405, 0xFF3FD8F0, 0xFF3FD8F0, 0xFFFF7A2E, 0xFFE8FBFF),
      palette: pal([0xFFFF7A2E, 0xFF3FD8F0, 0xFF1D8FB0, 0xFF0E4A5E], [0, 0.22, 0.62, 1], 0xFFFFB27A, 0xEC, 0x403FD8F0, 0xFF3FD8F0),
      stage: stage(0xFF030506, 0.32, 0xFFEAFBFF, 0xFFB5DCE6, 0xFF86AAB5, 0xFF6D909B, 0xFF0C1215),
    },
    {
      name: 'Red Night',
      meter: meter(0.022, 0xFF0A0505, 0xFF3C1612, 0xFFFF3A22, 0xFFE52A14, 0xFFB81A0C, 0xFF1C0503, 0xFF1C0503, 0xFF3A0804, 0xFF1C0503),
      palette: pal([0xFFFF9A84, 0xFFFF3A22, 0xFFB01E10, 0xFF500B05], [0, 0.28, 0.64, 1], 0xFFFFC8BB, 0xE0, 0x40FF3A22, 0xFFFF3A22),
      stage: stage(0xFF050202, 0.32, 0xFFFFB4A8, 0xFFE08A7E, 0xFFB06358, 0xFF8A4A42, 0xFF160807),
    },
    {
      name: 'Silver Technics',
      meter: meter(0.03, 0xFF2A2D31, 0xFFB3B7BD, 0xFFFAFAF7, 0xFFECECE8, 0xFFD2D3CF, 0xFF14161A, 0xFF14161A, 0xFFC8161D, 0xFFD4141C),
      palette: pal([0xFFFFFFFF, 0xFFD9DBDE, 0xFFA3A8AF, 0xFF666B72], [0, 0.30, 0.66, 1], 0xFFE5232B, 0xF0, 0x40FFFFFF, 0xFFD9DBDE),
      stage: stage(0xFF08090A, 0.32, 0xFFF6F7F8, 0xFFD0D3D7, 0xFFA0A4AA, 0xFF868A90, 0xFF131517),
    },
  ];
})();

if (typeof module !== 'undefined') module.exports = GNG_SKINS;
