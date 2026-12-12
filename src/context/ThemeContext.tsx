import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import bannerAnimeTrain from '../assets/images/banner_anime_train_1796313828773.jpg';
import bannerYuruCamp from '../assets/images/banner_yuru_camp_1796313829953.jpg';
import bannerCoastalBreeze from '../assets/images/banner_coastal_breeze_1796313829761.jpg';
import bannerGoldenSunset from '../assets/images/banner_golden_sunset_1796313829481.jpg';
import bannerGalaxyBright from '../assets/images/banner_galaxy_bright_1796450593585.jpg';

export type ColorSwatchThemeId =
  | 'color-0077b6'
  | 'color-00b4d8'
  | 'color-ff6b6b'
  | 'color-f8f9fa'
  | 'color-1d3557'
  | 'color-1a3c40'
  | 'color-d4af37'
  | 'color-c85a32'
  | 'color-faf7f2'
  | 'color-2c2c2c'
  | 'color-2d6a4f'
  | 'color-74c69d'
  | 'color-e9c46a'
  | 'color-f4f6f0'
  | 'color-1b4332'
  | 'color-00a896'
  | 'color-6c63ff'
  | 'color-ffd166'
  | 'color-ffffff'
  | 'color-2b2d42'
  | 'color-0096c7'
  | 'color-90e0ef'
  | 'color-f77f00'
  | 'color-fdfdfd'
  | 'color-03045e';

export type ThemeId =
  | '13'
  | '14'
  | '3'
  | '4'
  | 'galaxy'
  | 'classic'
  | 'modern'
  | 'luxury'
  | 'nature'
  | 'vibrant'
  | 'summer'
  | ColorSwatchThemeId;

export interface ThemeMeta {
  id: ThemeId;
  group: 'scenic' | 'palette' | 'color';
  paletteGroupVi?: string;
  paletteGroupEn?: string;
  roleVi?: string;
  roleEn?: string;
  hex?: string;
  shortVi: string;
  shortEn: string;
  nameVi: string;
  nameEn: string;
  subtitleVi: string;
  subtitleEn: string;
  bannerImage: string;
  fallbackGradient: string;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  canvasHex: string;
  surfaceHex: string;
  inkHex: string;
  metaThemeColor: string;
  cssVars?: Record<string, string>;
}

interface ColorSpec {
  id: ColorSwatchThemeId;
  hex: string;
  paletteGroupKey: '01' | '02' | '03' | '04' | '05';
  paletteGroupVi: string;
  paletteGroupEn: string;
  roleVi: string;
  roleEn: string;
  shortVi: string;
  shortEn: string;
  mode: 'neutral-light' | 'chromatic-dark-text' | 'chromatic-white-text' | 'deep-ink';
  accentHex: string;
  inkHex: string;
  mutedHex: string;
  canvasHex: string;
  primaryOverride?: string;
  primaryHoverHex?: string;
  primaryInkHex: string;
  primarySoftHex: string;
  accentInkHex: string;
  accentSoftHex: string;
  accentTextHex: string;
  btnTextHex: string;
  surfaceSoftHex: string;
  borderHex: string;
  borderStrongHex: string;
  modalHeaderBg: string;
  modalHeaderText: string;
}

const COLOR_SPECS_25: ColorSpec[] = [
  // Row 01: Hiện Đại & Tin Cậy
  {
    id: 'color-0077b6',
    hex: '#0077B6',
    paletteGroupKey: '01',
    paletteGroupVi: '01. Hiện Đại & Tin Cậy',
    paletteGroupEn: '01. Modern & Reliable',
    roleVi: 'Chính',
    roleEn: 'Primary',
    shortVi: 'Xanh Đại Dương',
    shortEn: 'Ocean Blue',
    mode: 'chromatic-white-text',
    accentHex: '#FF6B6B',
    inkHex: '#1D3557',
    mutedHex: '#526782',
    canvasHex: '#EDF5FB',
    primaryHoverHex: '#005F94',
    primaryInkHex: '#005F94',
    primarySoftHex: '#E6F4FA',
    accentInkHex: '#B83232',
    accentSoftHex: '#FFF0F0',
    accentTextHex: '#1D3557',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#EFF6FC',
    borderHex: '#D9E8F6',
    borderStrongHex: '#94C6E7',
    modalHeaderBg: 'linear-gradient(135deg, #0077B6 0%, #0092C7 100%)',
    modalHeaderText: '#FFFFFF',
  },
  {
    id: 'color-00b4d8',
    hex: '#00B4D8',
    paletteGroupKey: '01',
    paletteGroupVi: '01. Hiện Đại & Tin Cậy',
    paletteGroupEn: '01. Modern & Reliable',
    roleVi: 'Phụ',
    roleEn: 'Secondary',
    shortVi: 'Xanh Bầu Trời',
    shortEn: 'Sky Cyan',
    mode: 'chromatic-dark-text',
    accentHex: '#0077B6',
    inkHex: '#1D3557',
    mutedHex: '#4E6A85',
    canvasHex: '#EAF8FC',
    primaryHoverHex: '#009DBE',
    primaryInkHex: '#006B85',
    primarySoftHex: '#E4F7FC',
    accentInkHex: '#005F94',
    accentSoftHex: '#E8F3FA',
    accentTextHex: '#FFFFFF',
    btnTextHex: '#082F49',
    surfaceSoftHex: '#EDF9FC',
    borderHex: '#D5EEF6',
    borderStrongHex: '#7AD7EC',
    modalHeaderBg: 'linear-gradient(135deg, #00B4D8 0%, #5CD5ED 100%)',
    modalHeaderText: '#082F49',
  },
  {
    id: 'color-ff6b6b',
    hex: '#FF6B6B',
    paletteGroupKey: '01',
    paletteGroupVi: '01. Hiện Đại & Tin Cậy',
    paletteGroupEn: '01. Modern & Reliable',
    roleVi: 'Nhấn',
    roleEn: 'Accent',
    shortVi: 'Cam San Hô',
    shortEn: 'Coral Red',
    mode: 'chromatic-dark-text',
    accentHex: '#0077B6',
    inkHex: '#3B181C',
    mutedHex: '#7A5458',
    canvasHex: '#FFF1F1',
    primaryHoverHex: '#F25555',
    primaryInkHex: '#B02A2A',
    primarySoftHex: '#FFECEC',
    accentInkHex: '#005F94',
    accentSoftHex: '#E9F4FA',
    accentTextHex: '#FFFFFF',
    btnTextHex: '#3B0A0A',
    surfaceSoftHex: '#FFF4F4',
    borderHex: '#F7DCDC',
    borderStrongHex: '#F5A3A3',
    modalHeaderBg: 'linear-gradient(135deg, #FF6B6B 0%, #FF9494 100%)',
    modalHeaderText: '#3B0A0A',
  },
  {
    id: 'color-f8f9fa',
    hex: '#F8F9FA',
    paletteGroupKey: '01',
    paletteGroupVi: '01. Hiện Đại & Tin Cậy',
    paletteGroupEn: '01. Modern & Reliable',
    roleVi: 'Nền',
    roleEn: 'Background',
    shortVi: 'Trắng Xám Nhạt',
    shortEn: 'Cool Mist White',
    mode: 'neutral-light',
    accentHex: '#FF6B6B',
    inkHex: '#1D3557',
    mutedHex: '#526782',
    canvasHex: '#F8F9FA',
    primaryOverride: '#0077B6',
    primaryHoverHex: '#005F94',
    primaryInkHex: '#005F94',
    primarySoftHex: '#E6F4FA',
    accentInkHex: '#B83232',
    accentSoftHex: '#FFF0F0',
    accentTextHex: '#1D3557',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#F1F3F5',
    borderHex: '#E2E6EA',
    borderStrongHex: '#A6C8E5',
    modalHeaderBg: 'linear-gradient(135deg, #0077B6 0%, #0092C7 100%)',
    modalHeaderText: '#FFFFFF',
  },
  {
    id: 'color-1d3557',
    hex: '#1D3557',
    paletteGroupKey: '01',
    paletteGroupVi: '01. Hiện Đại & Tin Cậy',
    paletteGroupEn: '01. Modern & Reliable',
    roleVi: 'Chữ',
    roleEn: 'Deep Ink',
    shortVi: 'Xanh Đen Đậm',
    shortEn: 'Deep Midnight',
    mode: 'deep-ink',
    accentHex: '#00B4D8',
    inkHex: '#1D3557',
    mutedHex: '#4E627D',
    canvasHex: '#EDF2F8',
    primaryHoverHex: '#152842',
    primaryInkHex: '#1D3557',
    primarySoftHex: '#E7EEF6',
    accentInkHex: '#006B85',
    accentSoftHex: '#E4F7FC',
    accentTextHex: '#082F49',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#F1F4F9',
    borderHex: '#D8E0EC',
    borderStrongHex: '#8CA3C2',
    modalHeaderBg: 'linear-gradient(135deg, #1D3557 0%, #2C4D7A 100%)',
    modalHeaderText: '#FFFFFF',
  },

  // Row 02: Sang Trọng & Nghỉ Dưỡng
  {
    id: 'color-1a3c40',
    hex: '#1A3C40',
    paletteGroupKey: '02',
    paletteGroupVi: '02. Sang Trọng & Nghỉ Dưỡng',
    paletteGroupEn: '02. Luxury & Resort',
    roleVi: 'Chính',
    roleEn: 'Primary',
    shortVi: 'Xanh Cổ Vịt Đậm',
    shortEn: 'Deep Teal Slate',
    mode: 'chromatic-white-text',
    accentHex: '#D4AF37',
    inkHex: '#1A3C40',
    mutedHex: '#56696B',
    canvasHex: '#ECF2F2',
    primaryHoverHex: '#122B2E',
    primaryInkHex: '#1A3C40',
    primarySoftHex: '#E8EFEF',
    accentInkHex: '#7D610B',
    accentSoftHex: '#FBF5E2',
    accentTextHex: '#2C2205',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#F0F5F5',
    borderHex: '#D6E2E2',
    borderStrongHex: '#8FB0B3',
    modalHeaderBg: 'linear-gradient(135deg, #1A3C40 0%, #265358 100%)',
    modalHeaderText: '#FAF7F2',
  },
  {
    id: 'color-d4af37',
    hex: '#D4AF37',
    paletteGroupKey: '02',
    paletteGroupVi: '02. Sang Trọng & Nghỉ Dưỡng',
    paletteGroupEn: '02. Luxury & Resort',
    roleVi: 'Phụ',
    roleEn: 'Secondary',
    shortVi: 'Vàng Champagne',
    shortEn: 'Champagne Gold',
    mode: 'chromatic-dark-text',
    accentHex: '#1A3C40',
    inkHex: '#2C2C2C',
    mutedHex: '#696252',
    canvasHex: '#FBF6E8',
    primaryHoverHex: '#C29D28',
    primaryInkHex: '#7D610B',
    primarySoftHex: '#F9F2D9',
    accentInkHex: '#1A3C40',
    accentSoftHex: '#EBF1F1',
    accentTextHex: '#FFFFFF',
    btnTextHex: '#2C2205',
    surfaceSoftHex: '#F8F4E6',
    borderHex: '#ECE2C3',
    borderStrongHex: '#D4AF37',
    modalHeaderBg: 'linear-gradient(135deg, #D4AF37 0%, #E7CA66 100%)',
    modalHeaderText: '#2C2205',
  },
  {
    id: 'color-c85a32',
    hex: '#C85A32',
    paletteGroupKey: '02',
    paletteGroupVi: '02. Sang Trọng & Nghỉ Dưỡng',
    paletteGroupEn: '02. Luxury & Resort',
    roleVi: 'Nhấn',
    roleEn: 'Accent',
    shortVi: 'Cam Đất Terracotta',
    shortEn: 'Terracotta',
    mode: 'chromatic-white-text',
    accentHex: '#D4AF37',
    inkHex: '#2C2C2C',
    mutedHex: '#6E5B54',
    canvasHex: '#FCF1EC',
    primaryHoverHex: '#AE4A25',
    primaryInkHex: '#9E401E',
    primarySoftHex: '#FAECE6',
    accentInkHex: '#7D610B',
    accentSoftHex: '#FBF5E2',
    accentTextHex: '#2C2205',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#F9F0EC',
    borderHex: '#EED9D0',
    borderStrongHex: '#DF9B80',
    modalHeaderBg: 'linear-gradient(135deg, #C85A32 0%, #D9724C 100%)',
    modalHeaderText: '#FFFFFF',
  },
  {
    id: 'color-faf7f2',
    hex: '#FAF7F2',
    paletteGroupKey: '02',
    paletteGroupVi: '02. Sang Trọng & Nghỉ Dưỡng',
    paletteGroupEn: '02. Luxury & Resort',
    roleVi: 'Nền',
    roleEn: 'Background',
    shortVi: 'Trắng Kem Ấm',
    shortEn: 'Warm Cream',
    mode: 'neutral-light',
    accentHex: '#C85A32',
    inkHex: '#2C2C2C',
    mutedHex: '#66615A',
    canvasHex: '#FAF7F2',
    primaryOverride: '#1A3C40',
    primaryHoverHex: '#122B2E',
    primaryInkHex: '#1A3C40',
    primarySoftHex: '#EBF1F1',
    accentInkHex: '#9E401E',
    accentSoftHex: '#FDF1EC',
    accentTextHex: '#FFFFFF',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#F4EFE6',
    borderHex: '#EAE2D3',
    borderStrongHex: '#D4AF37',
    modalHeaderBg: 'linear-gradient(135deg, #1A3C40 0%, #265358 100%)',
    modalHeaderText: '#FAF7F2',
  },
  {
    id: 'color-2c2c2c',
    hex: '#2C2C2C',
    paletteGroupKey: '02',
    paletteGroupVi: '02. Sang Trọng & Nghỉ Dưỡng',
    paletteGroupEn: '02. Luxury & Resort',
    roleVi: 'Chữ',
    roleEn: 'Deep Ink',
    shortVi: 'Xám Than',
    shortEn: 'Charcoal Gray',
    mode: 'deep-ink',
    accentHex: '#D4AF37',
    inkHex: '#2C2C2C',
    mutedHex: '#616161',
    canvasHex: '#F2F2F3',
    primaryHoverHex: '#1C1C1C',
    primaryInkHex: '#2C2C2C',
    primarySoftHex: '#ECECED',
    accentInkHex: '#7D610B',
    accentSoftHex: '#FBF5E2',
    accentTextHex: '#2C2205',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#F4F4F5',
    borderHex: '#DFDFE2',
    borderStrongHex: '#A6A6AD',
    modalHeaderBg: 'linear-gradient(135deg, #2C2C2C 0%, #434343 100%)',
    modalHeaderText: '#FFFFFF',
  },

  // Row 03: Khám Phá & Thiên Nhiên
  {
    id: 'color-2d6a4f',
    hex: '#2D6A4F',
    paletteGroupKey: '03',
    paletteGroupVi: '03. Khám Phá & Thiên Nhiên',
    paletteGroupEn: '03. Explore & Nature',
    roleVi: 'Chính',
    roleEn: 'Primary',
    shortVi: 'Xanh Rừng Sâu',
    shortEn: 'Deep Forest',
    mode: 'chromatic-white-text',
    accentHex: '#E9C46A',
    inkHex: '#1B4332',
    mutedHex: '#4E6B5D',
    canvasHex: '#ECF4EF',
    primaryHoverHex: '#21513B',
    primaryInkHex: '#1F533C',
    primarySoftHex: '#E8F3EC',
    accentInkHex: '#7A5C12',
    accentSoftHex: '#FCF6E3',
    accentTextHex: '#1B4332',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#EFF5F0',
    borderHex: '#D7E5DC',
    borderStrongHex: '#8EC1A7',
    modalHeaderBg: 'linear-gradient(135deg, #2D6A4F 0%, #3E8464 100%)',
    modalHeaderText: '#FFFFFF',
  },
  {
    id: 'color-74c69d',
    hex: '#74C69D',
    paletteGroupKey: '03',
    paletteGroupVi: '03. Khám Phá & Thiên Nhiên',
    paletteGroupEn: '03. Explore & Nature',
    roleVi: 'Phụ',
    roleEn: 'Secondary',
    shortVi: 'Xanh Lá Xô Thơm',
    shortEn: 'Sage Green',
    mode: 'chromatic-dark-text',
    accentHex: '#2D6A4F',
    inkHex: '#1B4332',
    mutedHex: '#486B5A',
    canvasHex: '#EDF8F2',
    primaryHoverHex: '#5CB689',
    primaryInkHex: '#236143',
    primarySoftHex: '#E7F6EE',
    accentInkHex: '#1F533C',
    accentSoftHex: '#E8F3EC',
    accentTextHex: '#FFFFFF',
    btnTextHex: '#123624',
    surfaceSoftHex: '#EFF8F3',
    borderHex: '#D5EBD9',
    borderStrongHex: '#74C69D',
    modalHeaderBg: 'linear-gradient(135deg, #74C69D 0%, #96D8B7 100%)',
    modalHeaderText: '#123624',
  },
  {
    id: 'color-e9c46a',
    hex: '#E9C46A',
    paletteGroupKey: '03',
    paletteGroupVi: '03. Khám Phá & Thiên Nhiên',
    paletteGroupEn: '03. Explore & Nature',
    roleVi: 'Nhấn',
    roleEn: 'Accent',
    shortVi: 'Vàng Mù Tạt',
    shortEn: 'Mustard Gold',
    mode: 'chromatic-dark-text',
    accentHex: '#2D6A4F',
    inkHex: '#1B4332',
    mutedHex: '#5C6952',
    canvasHex: '#FCF7E8',
    primaryHoverHex: '#DAB252',
    primaryInkHex: '#7A5C12',
    primarySoftHex: '#FBF3DA',
    accentInkHex: '#1F533C',
    accentSoftHex: '#E8F3EC',
    accentTextHex: '#FFFFFF',
    btnTextHex: '#1B4332',
    surfaceSoftHex: '#FAF5E6',
    borderHex: '#EFE4C4',
    borderStrongHex: '#E9C46A',
    modalHeaderBg: 'linear-gradient(135deg, #E9C46A 0%, #F2D68D 100%)',
    modalHeaderText: '#1B4332',
  },
  {
    id: 'color-f4f6f0',
    hex: '#F4F6F0',
    paletteGroupKey: '03',
    paletteGroupVi: '03. Khám Phá & Thiên Nhiên',
    paletteGroupEn: '03. Explore & Nature',
    roleVi: 'Nền',
    roleEn: 'Background',
    shortVi: 'Trắng Ngà',
    shortEn: 'Ivory Mist',
    mode: 'neutral-light',
    accentHex: '#E9C46A',
    inkHex: '#1B4332',
    mutedHex: '#4E6B5D',
    canvasHex: '#F4F6F0',
    primaryOverride: '#2D6A4F',
    primaryHoverHex: '#21513B',
    primaryInkHex: '#1F533C',
    primarySoftHex: '#E9F3EE',
    accentInkHex: '#7A5C12',
    accentSoftHex: '#FCF6E3',
    accentTextHex: '#1B4332',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#ECF0E6',
    borderHex: '#DCE3D3',
    borderStrongHex: '#9ACBB2',
    modalHeaderBg: 'linear-gradient(135deg, #2D6A4F 0%, #3E8464 100%)',
    modalHeaderText: '#FFFFFF',
  },
  {
    id: 'color-1b4332',
    hex: '#1B4332',
    paletteGroupKey: '03',
    paletteGroupVi: '03. Khám Phá & Thiên Nhiên',
    paletteGroupEn: '03. Explore & Nature',
    roleVi: 'Chữ',
    roleEn: 'Deep Ink',
    shortVi: 'Xanh Rêu Đậm',
    shortEn: 'Dark Moss',
    mode: 'deep-ink',
    accentHex: '#74C69D',
    inkHex: '#1B4332',
    mutedHex: '#48695B',
    canvasHex: '#ECF3EF',
    primaryHoverHex: '#133124',
    primaryInkHex: '#1B4332',
    primarySoftHex: '#E6F0EB',
    accentInkHex: '#236143',
    accentSoftHex: '#E7F6EE',
    accentTextHex: '#123624',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#F0F5F2',
    borderHex: '#D5E2DA',
    borderStrongHex: '#84B09A',
    modalHeaderBg: 'linear-gradient(135deg, #1B4332 0%, #2B5E48 100%)',
    modalHeaderText: '#FFFFFF',
  },

  // Row 04: Năng Động & Trẻ Trung
  {
    id: 'color-00a896',
    hex: '#00A896',
    paletteGroupKey: '04',
    paletteGroupVi: '04. Năng Động & Trẻ Trung',
    paletteGroupEn: '04. Vibrant & Youthful',
    roleVi: 'Chính',
    roleEn: 'Primary',
    shortVi: 'Xanh Ngọc Teal',
    shortEn: 'Bright Teal',
    mode: 'chromatic-dark-text',
    accentHex: '#6C63FF',
    inkHex: '#2B2D42',
    mutedHex: '#586175',
    canvasHex: '#E9F8F6',
    primaryHoverHex: '#009282',
    primaryInkHex: '#006B5F',
    primarySoftHex: '#E4F7F5',
    accentInkHex: '#4A41D9',
    accentSoftHex: '#EFEEFF',
    accentTextHex: '#FFFFFF',
    btnTextHex: '#04332E',
    surfaceSoftHex: '#EDF9F7',
    borderHex: '#D3EFEA',
    borderStrongHex: '#6FD1C5',
    modalHeaderBg: 'linear-gradient(135deg, #00A896 0%, #43CBB9 100%)',
    modalHeaderText: '#04332E',
  },
  {
    id: 'color-6c63ff',
    hex: '#6C63FF',
    paletteGroupKey: '04',
    paletteGroupVi: '04. Năng Động & Trẻ Trung',
    paletteGroupEn: '04. Vibrant & Youthful',
    roleVi: 'Phụ',
    roleEn: 'Secondary',
    shortVi: 'Tím Oải Hương',
    shortEn: 'Lavender Violet',
    mode: 'chromatic-white-text',
    accentHex: '#00A896',
    inkHex: '#2B2D42',
    mutedHex: '#5C607B',
    canvasHex: '#F1F0FF',
    primaryHoverHex: '#564DF0',
    primaryInkHex: '#4A41D9',
    primarySoftHex: '#EFEEFF',
    accentInkHex: '#006B5F',
    accentSoftHex: '#E4F7F5',
    accentTextHex: '#04332E',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#F3F2FF',
    borderHex: '#DFDDFB',
    borderStrongHex: '#A7A2FF',
    modalHeaderBg: 'linear-gradient(135deg, #6C63FF 0%, #867FFF 100%)',
    modalHeaderText: '#FFFFFF',
  },
  {
    id: 'color-ffd166',
    hex: '#FFD166',
    paletteGroupKey: '04',
    paletteGroupVi: '04. Năng Động & Trẻ Trung',
    paletteGroupEn: '04. Vibrant & Youthful',
    roleVi: 'Nhấn',
    roleEn: 'Accent',
    shortVi: 'Vàng Nắng',
    shortEn: 'Sunny Yellow',
    mode: 'chromatic-dark-text',
    accentHex: '#00A896',
    inkHex: '#2B2D42',
    mutedHex: '#645F53',
    canvasHex: '#FFF8E6',
    primaryHoverHex: '#F4BF45',
    primaryInkHex: '#8A5E00',
    primarySoftHex: '#FFF6DB',
    accentInkHex: '#006B5F',
    accentSoftHex: '#E4F7F5',
    accentTextHex: '#04332E',
    btnTextHex: '#2B2D42',
    surfaceSoftHex: '#FFF9E8',
    borderHex: '#F5E7C0',
    borderStrongHex: '#FFD166',
    modalHeaderBg: 'linear-gradient(135deg, #FFD166 0%, #FFE094 100%)',
    modalHeaderText: '#2B2D42',
  },
  {
    id: 'color-ffffff',
    hex: '#FFFFFF',
    paletteGroupKey: '04',
    paletteGroupVi: '04. Năng Động & Trẻ Trung',
    paletteGroupEn: '04. Vibrant & Youthful',
    roleVi: 'Nền',
    roleEn: 'Background',
    shortVi: 'Trắng Tinh',
    shortEn: 'Pure White',
    mode: 'neutral-light',
    accentHex: '#FFD166',
    inkHex: '#2B2D42',
    mutedHex: '#5C607B',
    canvasHex: '#FFFFFF',
    primaryOverride: '#00A896',
    primaryHoverHex: '#008C7D',
    primaryInkHex: '#006B5F',
    primarySoftHex: '#E6F7F5',
    accentInkHex: '#8A5E00',
    accentSoftHex: '#FFF8E1',
    accentTextHex: '#2B2D42',
    btnTextHex: '#04332E',
    surfaceSoftHex: '#F4F6F9',
    borderHex: '#E5E7F0',
    borderStrongHex: '#9FDCD5',
    modalHeaderBg: 'linear-gradient(135deg, #00A896 0%, #43CBB9 100%)',
    modalHeaderText: '#04332E',
  },
  {
    id: 'color-2b2d42',
    hex: '#2B2D42',
    paletteGroupKey: '04',
    paletteGroupVi: '04. Năng Động & Trẻ Trung',
    paletteGroupEn: '04. Vibrant & Youthful',
    roleVi: 'Chữ',
    roleEn: 'Deep Ink',
    shortVi: 'Đen Xám',
    shortEn: 'Space Slate',
    mode: 'deep-ink',
    accentHex: '#6C63FF',
    inkHex: '#2B2D42',
    mutedHex: '#5B5E76',
    canvasHex: '#F0F1F6',
    primaryHoverHex: '#1E2030',
    primaryInkHex: '#2B2D42',
    primarySoftHex: '#ECEEF5',
    accentInkHex: '#4A41D9',
    accentSoftHex: '#EFEEFF',
    accentTextHex: '#FFFFFF',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#F4F5F9',
    borderHex: '#DCDEE8',
    borderStrongHex: '#9498B8',
    modalHeaderBg: 'linear-gradient(135deg, #2B2D42 0%, #3F4260 100%)',
    modalHeaderText: '#FFFFFF',
  },

  // Row 05: Biển Đảo & Mùa Hè
  {
    id: 'color-0096c7',
    hex: '#0096C7',
    paletteGroupKey: '05',
    paletteGroupVi: '05. Biển Đảo & Mùa Hè',
    paletteGroupEn: '05. Island & Summer',
    roleVi: 'Chính',
    roleEn: 'Primary',
    shortVi: 'Xanh Biển Nhiệt Đới',
    shortEn: 'Tropical Blue',
    mode: 'chromatic-dark-text',
    accentHex: '#F77F00',
    inkHex: '#03045E',
    mutedHex: '#44508A',
    canvasHex: '#EAF7FC',
    primaryHoverHex: '#0081AB',
    primaryInkHex: '#006385',
    primarySoftHex: '#E4F5FB',
    accentInkHex: '#A65200',
    accentSoftHex: '#FFF3E5',
    accentTextHex: '#03045E',
    btnTextHex: '#032842',
    surfaceSoftHex: '#EDF8FC',
    borderHex: '#D5EEF7',
    borderStrongHex: '#6EC8E6',
    modalHeaderBg: 'linear-gradient(135deg, #0096C7 0%, #48BCE0 100%)',
    modalHeaderText: '#032842',
  },
  {
    id: 'color-90e0ef',
    hex: '#90E0EF',
    paletteGroupKey: '05',
    paletteGroupVi: '05. Biển Đảo & Mùa Hè',
    paletteGroupEn: '05. Island & Summer',
    roleVi: 'Phụ',
    roleEn: 'Secondary',
    shortVi: 'Xanh Bạc Hà Nhạt',
    shortEn: 'Mint Aqua',
    mode: 'chromatic-dark-text',
    accentHex: '#0096C7',
    inkHex: '#03045E',
    mutedHex: '#44578A',
    canvasHex: '#ECFAFD',
    primaryHoverHex: '#71D3E6',
    primaryInkHex: '#006885',
    primarySoftHex: '#E6F9FD',
    accentInkHex: '#006385',
    accentSoftHex: '#E4F5FB',
    accentTextHex: '#032842',
    btnTextHex: '#03045E',
    surfaceSoftHex: '#EFFBFD',
    borderHex: '#D4F2F8',
    borderStrongHex: '#71D3E6',
    modalHeaderBg: 'linear-gradient(135deg, #90E0EF 0%, #BEEEF7 100%)',
    modalHeaderText: '#03045E',
  },
  {
    id: 'color-f77f00',
    hex: '#F77F00',
    paletteGroupKey: '05',
    paletteGroupVi: '05. Biển Đảo & Mùa Hè',
    paletteGroupEn: '05. Island & Summer',
    roleVi: 'Nhấn',
    roleEn: 'Accent',
    shortVi: 'Cam Hoàng Hôn',
    shortEn: 'Sunset Orange',
    mode: 'chromatic-dark-text',
    accentHex: '#0096C7',
    inkHex: '#2E1800',
    mutedHex: '#7A5434',
    canvasHex: '#FFF3E6',
    primaryHoverHex: '#DE7000',
    primaryInkHex: '#A65200',
    primarySoftHex: '#FFF0DF',
    accentInkHex: '#006385',
    accentSoftHex: '#E4F5FB',
    accentTextHex: '#032842',
    btnTextHex: '#2E1400',
    surfaceSoftHex: '#FFF5EB',
    borderHex: '#F7DFC6',
    borderStrongHex: '#F7B066',
    modalHeaderBg: 'linear-gradient(135deg, #F77F00 0%, #FFA33E 100%)',
    modalHeaderText: '#2E1400',
  },
  {
    id: 'color-fdfdfd',
    hex: '#FDFDFD',
    paletteGroupKey: '05',
    paletteGroupVi: '05. Biển Đảo & Mùa Hè',
    paletteGroupEn: '05. Island & Summer',
    roleVi: 'Nền',
    roleEn: 'Background',
    shortVi: 'Trắng Cát',
    shortEn: 'Sand White',
    mode: 'neutral-light',
    accentHex: '#F77F00',
    inkHex: '#03045E',
    mutedHex: '#44508A',
    canvasHex: '#FDFDFD',
    primaryOverride: '#0096C7',
    primaryHoverHex: '#0081AB',
    primaryInkHex: '#006385',
    primarySoftHex: '#E6F7FC',
    accentInkHex: '#A65200',
    accentSoftHex: '#FFF3E5',
    accentTextHex: '#03045E',
    btnTextHex: '#032842',
    surfaceSoftHex: '#F1F7FA',
    borderHex: '#E2EBF0',
    borderStrongHex: '#90E0EF',
    modalHeaderBg: 'linear-gradient(135deg, #0096C7 0%, #48BCE0 100%)',
    modalHeaderText: '#032842',
  },
  {
    id: 'color-03045e',
    hex: '#03045E',
    paletteGroupKey: '05',
    paletteGroupVi: '05. Biển Đảo & Mùa Hè',
    paletteGroupEn: '05. Island & Summer',
    roleVi: 'Chữ',
    roleEn: 'Deep Ink',
    shortVi: 'Xanh Navy Đậm',
    shortEn: 'Deep Navy',
    mode: 'deep-ink',
    accentHex: '#0096C7',
    inkHex: '#03045E',
    mutedHex: '#424788',
    canvasHex: '#ECEEFF',
    primaryHoverHex: '#020345',
    primaryInkHex: '#03045E',
    primarySoftHex: '#E8EAFF',
    accentInkHex: '#006385',
    accentSoftHex: '#E4F5FB',
    accentTextHex: '#032842',
    btnTextHex: '#FFFFFF',
    surfaceSoftHex: '#F1F2FA',
    borderHex: '#D6D8F0',
    borderStrongHex: '#8488CE',
    modalHeaderBg: 'linear-gradient(135deg, #03045E 0%, #17198A 100%)',
    modalHeaderText: '#FFFFFF',
  },
];

function buildColorThemeMeta(spec: ColorSpec): ThemeMeta {
  const primaryVal = spec.primaryOverride || spec.hex;
  const isNeutral = spec.mode === 'neutral-light';
  const isDarkBtnText = spec.btnTextHex !== '#FFFFFF';
  const bannerGrad = isNeutral
    ? `linear-gradient(135deg, ${primaryVal} 0%, ${spec.accentHex} 100%)`
    : `linear-gradient(135deg, ${spec.hex} 0%, ${spec.accentHex} 100%)`;

  const cssVars: Record<string, string> = {
    '--tm-canvas': spec.canvasHex,
    '--tm-canvas-glow': isNeutral
      ? 'none'
      : `radial-gradient(circle at 12% 0%, color-mix(in srgb, ${spec.hex} 20%, transparent) 0%, transparent 48%), radial-gradient(circle at 88% 8%, color-mix(in srgb, ${spec.accentHex} 12%, transparent) 0%, transparent 44%)`,
    '--tm-canvas-size': isNeutral ? 'auto' : '100% 100%, 100% 100%',
    '--tm-surface': '#FFFFFF',
    '--tm-surface-soft': spec.surfaceSoftHex,
    '--tm-surface-nav': 'rgba(255, 255, 255, 0.94)',
    '--tm-ink': spec.inkHex,
    '--tm-muted': spec.mutedHex,
    '--tm-border': spec.borderHex,
    '--tm-border-strong': spec.borderStrongHex,
    '--tm-border-w': '1px',
    '--tm-primary': primaryVal,
    '--tm-primary-bg': primaryVal,
    '--tm-primary-hover': spec.primaryHoverHex || primaryVal,
    '--tm-primary-hover-bg': spec.primaryHoverHex || primaryVal,
    '--tm-primary-bevel': spec.primaryHoverHex || primaryVal,
    '--tm-btn-text': spec.btnTextHex,
    '--tm-btn-border': isDarkBtnText ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 255, 255, 0.22)',
    '--tm-primary-soft': spec.primarySoftHex,
    '--tm-primary-ink': spec.primaryInkHex,
    '--tm-accent': spec.accentHex,
    '--tm-accent-hover': spec.accentHex,
    '--tm-accent-text': spec.accentTextHex,
    '--tm-accent-soft': spec.accentSoftHex,
    '--tm-accent-ink': spec.accentInkHex,
    '--tm-modal-header-bg': spec.modalHeaderBg,
    '--tm-modal-header-text': spec.modalHeaderText,
    '--tm-shadow-card': `0 1px 2px rgba(15, 23, 42, 0.04), 0 8px 24px -10px color-mix(in srgb, ${primaryVal} 14%, transparent)`,
    '--tm-btn-shadow': `0 2px 0 color-mix(in srgb, ${primaryVal} 35%, rgba(0,0,0,0.18)), 0 6px 14px -6px color-mix(in srgb, ${primaryVal} 28%, transparent)`,
    '--tm-btn-soft-shadow': '0 1px 2px rgba(15, 23, 42, 0.04)',
    '--tm-hero-scrim': 'linear-gradient(180deg, rgba(15, 23, 42, 0.08) 0%, rgba(15, 23, 42, 0.16) 48%, rgba(15, 23, 42, 0.58) 100%)',
    '--tm-tab-badge-bg': isDarkBtnText ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.24)',
    '--tm-tab-badge-text': isDarkBtnText ? spec.btnTextHex : '#FFFFFF',
  };

  return {
    id: spec.id,
    group: 'color',
    paletteGroupVi: spec.paletteGroupVi,
    paletteGroupEn: spec.paletteGroupEn,
    roleVi: spec.roleVi,
    roleEn: spec.roleEn,
    hex: spec.hex,
    shortVi: spec.shortVi,
    shortEn: spec.shortEn,
    nameVi: `${spec.shortVi} (${spec.hex})`,
    nameEn: `${spec.shortEn} (${spec.hex})`,
    subtitleVi: `${spec.paletteGroupVi} · ${spec.roleVi}`,
    subtitleEn: `${spec.paletteGroupEn} · ${spec.roleEn}`,
    bannerImage: '',
    fallbackGradient: bannerGrad,
    primaryHex: spec.hex,
    secondaryHex: spec.hex,
    accentHex: spec.accentHex,
    canvasHex: spec.canvasHex,
    surfaceHex: '#FFFFFF',
    inkHex: spec.inkHex,
    metaThemeColor: primaryVal,
    cssVars,
  };
}

const COLOR_THEME_CONFIGS: Record<string, ThemeMeta> = Object.fromEntries(
  COLOR_SPECS_25.map((spec) => [spec.id, buildColorThemeMeta(spec)])
);

export const THEME_ORDER: ThemeId[] = [
  '13',
  '14',
  '3',
  '4',
  'galaxy',
  'classic',
  ...COLOR_SPECS_25.map((s) => s.id),
];

export const THEME_CONFIGS: Record<ThemeId, ThemeMeta> = {
  '13': {
    id: '13',
    group: 'scenic',
    shortVi: 'Tàu Biển',
    shortEn: 'Coastal Train',
    nameVi: 'Tàu Biển Anime',
    nameEn: 'Coastal Train Anime',
    subtitleVi: 'Mây xanh dịu • Tươi trẻ hiện đại',
    subtitleEn: 'Soft periwinkle sky & calm pastel',
    bannerImage: bannerAnimeTrain,
    fallbackGradient: 'linear-gradient(135deg, #B4D6FB 0%, #D8EBFD 56%, #F6D8CE 100%)',
    primaryHex: '#A7CEFA',
    secondaryHex: '#D8EBFD',
    accentHex: '#F2A794',
    canvasHex: '#F7F9FC',
    surfaceHex: '#FFFFFF',
    inkHex: '#1E2E45',
    metaThemeColor: '#A7CEFA',
  },
  '14': {
    id: '14',
    group: 'scenic',
    shortVi: 'Cắm Trại',
    shortEn: 'Campfire',
    nameVi: 'Cắm Trại Rừng Thông',
    nameEn: 'Yuru Camp Twilight',
    subtitleVi: 'Xanh xô thơm • Ấm áp thư giãn',
    subtitleEn: 'Calm matcha sage & cozy apricot',
    bannerImage: bannerYuruCamp,
    fallbackGradient: 'linear-gradient(135deg, #4A876E 0%, #6DA88F 58%, #E09172 100%)',
    primaryHex: '#4A876E',
    secondaryHex: '#6DA88F',
    accentHex: '#E09172',
    canvasHex: '#F7F8F5',
    surfaceHex: '#FFFFFF',
    inkHex: '#21332A',
    metaThemeColor: '#4A876E',
  },
  '3': {
    id: '3',
    group: 'scenic',
    shortVi: 'Gió Biển',
    shortEn: 'Sea Breeze',
    nameVi: 'Gió Biển & Cát Nắng',
    nameEn: 'Coastal Breeze',
    subtitleVi: 'Ngọc sương mờ • Nhẹ nhàng tinh tế',
    subtitleEn: 'Misty sea-glass & warm sand',
    bannerImage: bannerCoastalBreeze,
    fallbackGradient: 'linear-gradient(135deg, #3D8F9C 0%, #6EB5C0 58%, #E89E68 100%)',
    primaryHex: '#3D8F9C',
    secondaryHex: '#6EB5C0',
    accentHex: '#E89E68',
    canvasHex: '#F6F9FA',
    surfaceHex: '#FFFFFF',
    inkHex: '#1B353D',
    metaThemeColor: '#3D8F9C',
  },
  '4': {
    id: '4',
    group: 'scenic',
    shortVi: 'Hoàng Hôn',
    shortEn: 'Sunset',
    nameVi: 'Hoàng Hôn Lãng Du',
    nameEn: 'Golden Wanderlust',
    subtitleVi: 'San hô khói • Dịu êm hiện đại',
    subtitleEn: 'Dusty coral sunset & soft sage',
    bannerImage: bannerGoldenSunset,
    fallbackGradient: 'linear-gradient(135deg, #C8654F 0%, #DF8975 58%, #77AE95 100%)',
    primaryHex: '#C8654F',
    secondaryHex: '#DF8975',
    accentHex: '#579479',
    canvasHex: '#FAF7F5',
    surfaceHex: '#FFFFFF',
    inkHex: '#38251E',
    metaThemeColor: '#C8654F',
  },
  galaxy: {
    id: 'galaxy',
    group: 'scenic',
    shortVi: 'Galaxy',
    shortEn: 'Galaxy',
    nameVi: 'Thiên Hà Galaxy',
    nameEn: 'Starlight Galaxy',
    subtitleVi: 'Ngân hà sáng • Pastel dịu nhẹ',
    subtitleEn: 'Luminous sky galaxy & champagne stars',
    bannerImage: bannerGalaxyBright,
    fallbackGradient: 'linear-gradient(135deg, #A9CEFB 0%, #D8E9FE 58%, #FCECC8 100%)',
    primaryHex: '#9AC5FA',
    secondaryHex: '#D8E9FE',
    accentHex: '#F2CA7E',
    canvasHex: '#F6F9FD',
    surfaceHex: '#FFFFFF',
    inkHex: '#182F4E',
    metaThemeColor: '#9AC5FA',
  },
  classic: {
    id: 'classic',
    group: 'scenic',
    shortVi: 'Teal Tối Giản',
    shortEn: 'Clean Teal',
    nameVi: 'Xanh Ngọc Tối Giản',
    nameEn: 'Minimalist Teal',
    subtitleVi: 'Giao diện tối giản quen thuộc',
    subtitleEn: 'Minimalist Teal & Slate',
    bannerImage: '',
    fallbackGradient: 'linear-gradient(135deg, #0D9488 0%, #14B8A6 56%, #38BDF8 100%)',
    primaryHex: '#0D9488',
    secondaryHex: '#14B8A6',
    accentHex: '#475569',
    canvasHex: '#F8FAFC',
    surfaceHex: '#FFFFFF',
    inkHex: '#0F172A',
    metaThemeColor: '#0D9488',
  },
  modern: {
    id: 'modern',
    group: 'palette',
    shortVi: 'Hiện Đại & Tin Cậy',
    shortEn: 'Modern & Reliable',
    nameVi: '01. Hiện Đại & Tin Cậy',
    nameEn: '01. Modern & Reliable',
    subtitleVi: 'Đặt vé máy bay, khách sạn, OTA',
    subtitleEn: 'Flights, hotels & OTA clarity',
    bannerImage: '',
    fallbackGradient: 'linear-gradient(135deg, #0077B6 0%, #00B4D8 62%, #FF6B6B 100%)',
    primaryHex: '#0077B6',
    secondaryHex: '#00B4D8',
    accentHex: '#FF6B6B',
    canvasHex: '#F8F9FA',
    surfaceHex: '#FFFFFF',
    inkHex: '#1D3557',
    metaThemeColor: '#0077B6',
  },
  luxury: {
    id: 'luxury',
    group: 'palette',
    shortVi: 'Sang Trọng & Nghỉ Dưỡng',
    shortEn: 'Luxury & Resort',
    nameVi: '02. Sang Trọng & Nghỉ Dưỡng',
    nameEn: '02. Luxury & Resort',
    subtitleVi: 'Resort, khách sạn cao cấp, du thuyền',
    subtitleEn: 'Resorts, villas & cruises',
    bannerImage: '',
    fallbackGradient: 'linear-gradient(135deg, #1A3C40 0%, #2B595E 56%, #D4AF37 100%)',
    primaryHex: '#1A3C40',
    secondaryHex: '#D4AF37',
    accentHex: '#C85A32',
    canvasHex: '#FAF7F2',
    surfaceHex: '#FFFFFF',
    inkHex: '#2C2C2C',
    metaThemeColor: '#1A3C40',
  },
  nature: {
    id: 'nature',
    group: 'palette',
    shortVi: 'Khám Phá & Thiên Nhiên',
    shortEn: 'Explore & Nature',
    nameVi: '03. Khám Phá & Thiên Nhiên',
    nameEn: '03. Explore & Nature',
    subtitleVi: 'Trekking, cắm trại, du lịch sinh thái',
    subtitleEn: 'Trekking, camping & eco-tours',
    bannerImage: '',
    fallbackGradient: 'linear-gradient(135deg, #2D6A4F 0%, #74C69D 62%, #E9C46A 100%)',
    primaryHex: '#2D6A4F',
    secondaryHex: '#74C69D',
    accentHex: '#E9C46A',
    canvasHex: '#F4F6F0',
    surfaceHex: '#FFFFFF',
    inkHex: '#1B4332',
    metaThemeColor: '#2D6A4F',
  },
  vibrant: {
    id: 'vibrant',
    group: 'palette',
    shortVi: 'Năng Động & Trẻ Trung',
    shortEn: 'Vibrant & Youthful',
    nameVi: '04. Năng Động & Trẻ Trung',
    nameEn: '04. Vibrant & Youthful',
    subtitleVi: 'Du lịch tự túc, phượt, lịch trình',
    subtitleEn: 'Backpacking, roadtrips & itineraries',
    bannerImage: '',
    fallbackGradient: 'linear-gradient(135deg, #00A896 0%, #6C63FF 64%, #FFD166 100%)',
    primaryHex: '#00A896',
    secondaryHex: '#6C63FF',
    accentHex: '#FFD166',
    canvasHex: '#FFFFFF',
    surfaceHex: '#FFFFFF',
    inkHex: '#2B2D42',
    metaThemeColor: '#00A896',
  },
  summer: {
    id: 'summer',
    group: 'palette',
    shortVi: 'Biển Đảo & Mùa Hè',
    shortEn: 'Island & Summer',
    nameVi: '05. Biển Đảo & Mùa Hè',
    nameEn: '05. Island & Summer',
    subtitleVi: 'Tour biển, lướt ván, đảo nhiệt đới',
    subtitleEn: 'Island tours, surf & tropical beaches',
    bannerImage: '',
    fallbackGradient: 'linear-gradient(135deg, #0096C7 0%, #90E0EF 60%, #F77F00 100%)',
    primaryHex: '#0096C7',
    secondaryHex: '#90E0EF',
    accentHex: '#F77F00',
    canvasHex: '#FDFDFD',
    surfaceHex: '#FFFFFF',
    inkHex: '#03045E',
    metaThemeColor: '#0096C7',
  },
  ...(COLOR_THEME_CONFIGS as Record<ColorSwatchThemeId, ThemeMeta>),
};

const ALL_MANAGED_CSS_VARS = Array.from(
  new Set(
    COLOR_SPECS_25.flatMap((s) => Object.keys(buildColorThemeMeta(s).cssVars || {}))
  )
);

const STORAGE_KEY = 'tripmate_ui_theme';
const DEFAULT_THEME_ID: ThemeId = '13';

function isValidThemeId(val: unknown): val is ThemeId {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(THEME_CONFIGS, val);
}

function getInitialThemeId(): ThemeId {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isValidThemeId(saved)) return saved;
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return DEFAULT_THEME_ID;
}

interface ThemeContextValue {
  themeId: ThemeId;
  theme: ThemeMeta;
  setThemeId: (id: ThemeId) => void;
  themes: ThemeMeta[];
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [themeId, setThemeIdState] = useState<ThemeId>(getInitialThemeId);

  const applyThemeAttributes = useCallback((id: ThemeId) => {
    const cfg = THEME_CONFIGS[id] || THEME_CONFIGS[DEFAULT_THEME_ID];
    if (typeof document !== 'undefined') {
      const rootEl = document.documentElement;
      rootEl.setAttribute('data-theme', cfg.id);
      ALL_MANAGED_CSS_VARS.forEach((varName) => {
        rootEl.style.removeProperty(varName);
      });
      if (cfg.cssVars) {
        Object.entries(cfg.cssVars).forEach(([varName, val]) => {
          rootEl.style.setProperty(varName, val);
        });
      }
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', cfg.metaThemeColor);
      }
    }
  }, []);

  useEffect(() => {
    applyThemeAttributes(themeId);
  }, [themeId, applyThemeAttributes]);

  const setThemeId = useCallback((id: ThemeId) => {
    const nextId = isValidThemeId(id) ? id : DEFAULT_THEME_ID;
    setThemeIdState(nextId);
    try {
      localStorage.setItem(STORAGE_KEY, nextId);
    } catch {
      // Ignore storage write errors
    }
    applyThemeAttributes(nextId);
  }, [applyThemeAttributes]);

  return (
    <ThemeContext.Provider
      value={{
        themeId,
        theme: THEME_CONFIGS[themeId] || THEME_CONFIGS[DEFAULT_THEME_ID],
        setThemeId,
        themes: THEME_ORDER.map((id) => THEME_CONFIGS[id]),
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextValue => {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      themeId: DEFAULT_THEME_ID,
      theme: THEME_CONFIGS[DEFAULT_THEME_ID],
      setThemeId: () => {},
      themes: THEME_ORDER.map((id) => THEME_CONFIGS[id]),
    };
  }
  return ctx;
};
