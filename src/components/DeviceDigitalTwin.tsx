import React, { useMemo, useState } from 'react';
import { FlipHorizontal2, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import type { HardwareConfig, SerializedGraph } from '../types/studio';

interface DeviceDigitalTwinProps {
  config: HardwareConfig;
  graph?: SerializedGraph;
  selectedPin: string | null;
  onSelectPin: (pinId: string) => void;
  onToggleTransport: () => void;
}

type PinCategory = 'gpio' | 'analog' | 'comm' | 'power' | 'system';

interface PinDef {
  id: string;
  gpio?: number;
  label: string;
  /** Side when looking at the Back of Grove Vision AI V2 (XIAO ESP32S3 RF shield facing up, USB-C pointing DOWN) */
  backSide: 'left' | 'right';
  /** 0..6 top-to-bottom toward USB-C at the bottom */
  index: number;
  category: PinCategory;
  activeWhen?: 'uart' | 'i2c' | 'always';
  description: string;
}

const IMG_CAMERA_OV5647_FRONT = '/assets/aistudio/IMG_29e6fd52-9fd9-4c39-a6ad-04fb082b654d_feffd882.jpg';
const IMG_CAMERA_OV5647_BACK = '/assets/aistudio/S244422c78f024597aff16646c07be39aG.jpg_480x480q75.jpg__2ac304c5.webp';
const IMG_GROVE_VISION_V2 = '/assets/aistudio/IMG_ec2f7f94-fc7e-4214-98ab-4caba4645875_a6f7137b.jpg';
const IMG_XIAO_ESP32S3 = '/assets/aistudio/IMG_10fd9cc2-3d14-41a8-bef3-08e005b7a1f4_a3cd2d4a.jpg';

// Verified physical pinout with USB-C facing DOWN (camera + straight white FPC ribbon at TOP):
// Looking at Back View (XIAO ESP32S3 mounted on Grove V2 back headers, USB-C DOWN):
//   Left header  (top->bottom toward USB-C): D7/RX, D8/SCK, D9/MISO, D10/MOSI, 3V3, GND, 5V/VBUS
//   Right header (top->bottom toward USB-C): D6/TX, D5/SCL, D4/SDA,  D3/A3,    D2/A2, D1/A1, D0/A0
// On Front View (board flipped horizontally around vertical axis, USB-C still DOWN), Left & Right swap.
const HEADER_PINS: PinDef[] = [
  {
    id: 'D7_RX',
    gpio: 44,
    label: 'D7 / RX',
    backSide: 'left',
    index: 0,
    category: 'comm',
    activeWhen: 'uart',
    description: 'GPIO44 · UART RX ← Grove Vision V2 TX (Base64 + JSON)',
  },
  {
    id: 'D8_SCK',
    gpio: 7,
    label: 'D8 / SCK',
    backSide: 'left',
    index: 1,
    category: 'gpio',
    description: 'GPIO7 · SPI SCK / Digital GPIO',
  },
  {
    id: 'D9_MISO',
    gpio: 8,
    label: 'D9 / MISO',
    backSide: 'left',
    index: 2,
    category: 'gpio',
    description: 'GPIO8 · SPI MISO / Digital GPIO',
  },
  {
    id: 'D10_MOSI',
    gpio: 9,
    label: 'D10 / MOSI',
    backSide: 'left',
    index: 3,
    category: 'gpio',
    description: 'GPIO9 · SPI MOSI / Digital GPIO',
  },
  {
    id: '3V3',
    label: '3V3',
    backSide: 'left',
    index: 4,
    category: 'power',
    activeWhen: 'always',
    description: '3.3V Regulated LDO Output',
  },
  {
    id: 'GND',
    label: 'GND',
    backSide: 'left',
    index: 5,
    category: 'system',
    activeWhen: 'always',
    description: 'Common Ground Reference',
  },
  {
    id: '5V',
    label: '5V / VBUS',
    backSide: 'left',
    index: 6,
    category: 'power',
    activeWhen: 'always',
    description: '5V USB-C VBUS Power Rail',
  },
  {
    id: 'D6_TX',
    gpio: 43,
    label: 'D6 / TX',
    backSide: 'right',
    index: 0,
    category: 'comm',
    activeWhen: 'uart',
    description: 'GPIO43 · UART TX → Grove Vision V2 RX (921600 bps)',
  },
  {
    id: 'D5_SCL',
    gpio: 6,
    label: 'D5 / SCL',
    backSide: 'right',
    index: 1,
    category: 'comm',
    activeWhen: 'i2c',
    description: 'GPIO6 · I2C SCL (400 kHz Fast Mode)',
  },
  {
    id: 'D4_SDA',
    gpio: 5,
    label: 'D4 / SDA',
    backSide: 'right',
    index: 2,
    category: 'comm',
    activeWhen: 'i2c',
    description: 'GPIO5 · I2C SDA (SSCMA Wire Client 0x62)',
  },
  {
    id: 'D3_A3',
    gpio: 4,
    label: 'D3 / A3',
    backSide: 'right',
    index: 3,
    category: 'analog',
    description: 'GPIO4 · ADC1_CH3 · Analog / Digital GPIO',
  },
  {
    id: 'D2_A2',
    gpio: 3,
    label: 'D2 / A2',
    backSide: 'right',
    index: 4,
    category: 'analog',
    description: 'GPIO3 · ADC1_CH2 · Analog / Digital GPIO',
  },
  {
    id: 'D1_A1',
    gpio: 2,
    label: 'D1 / A1',
    backSide: 'right',
    index: 5,
    category: 'analog',
    description: 'GPIO2 · ADC1_CH1 · Analog / Digital GPIO',
  },
  {
    id: 'D0_A0',
    gpio: 1,
    label: 'D0 / A0',
    backSide: 'right',
    index: 6,
    category: 'analog',
    description: 'GPIO1 · ADC1_CH0 · Analog / Digital GPIO',
  },
];

function getPinBadgeColors(
  pin: PinDef,
  transport: HardwareConfig['transport'],
  isSelected: boolean,
  isBoundByGraph: boolean,
): { bg: string; border: string; text: string; line: string } {
  const isCommActive =
    (pin.activeWhen === 'uart' && transport === 'uart') ||
    (pin.activeWhen === 'i2c' && transport === 'i2c');

  if (isSelected) {
    return { bg: '#0078D4', border: '#005A9E', text: '#FFFFFF', line: '#0078D4' };
  }
  if (isBoundByGraph) {
    return { bg: '#EFF6FC', border: '#0078D4', text: '#005A9E', line: '#0078D4' };
  }
  if (pin.category === 'power') {
    return { bg: '#FDE7E9', border: '#F1707B', text: '#A4262C', line: '#D13438' };
  }
  if (pin.category === 'system') {
    return { bg: '#F3F2F1', border: '#8A8886', text: '#323130', line: '#605E5C' };
  }
  if (isCommActive) {
    return { bg: '#EFF6FC', border: '#0078D4', text: '#005A9E', line: '#0078D4' };
  }
  if (pin.category === 'analog') {
    return { bg: '#FFF8E7', border: '#E6A700', text: '#7A5300', line: '#D97706' };
  }
  return { bg: '#F0FDF4', border: '#86EFAC', text: '#166534', line: '#16A34A' };
}

export const DeviceDigitalTwin: React.FC<DeviceDigitalTwinProps> = ({
  config,
  graph,
  selectedPin,
  onSelectPin,
  onToggleTransport,
}) => {
  const [side, setSide] = useState<'front' | 'back'>('back');
  const [zoom, setZoom] = useState(1);

  const { activePeripherals, gpioUsageMap } = useMemo(() => {
    const nodes = graph?.nodes ?? [];
    const peripherals: string[] = [
      `Camera (${config.sensor})`,
      'Ethos-U55',
      config.transport.toUpperCase(),
    ];
    const gpioMap = new Map<number, string[]>();
    const addGpio = (pinNum: number, role: string) => {
      if (!Number.isFinite(pinNum)) return;
      const list = gpioMap.get(pinNum) || [];
      if (!list.includes(role)) list.push(role);
      gpioMap.set(pinNum, list);
    };

    const kinds = new Set(nodes.map((n) => n.data.kind));
    if (kinds.has('wifi_ap_station')) peripherals.push('WiFi STA/AP');
    if (kinds.has('async_webserver')) peripherals.push('WebServer');
    if (kinds.has('mdns_responder')) peripherals.push('mDNS');
    if (kinds.has('object_tracker_sort')) peripherals.push('SORT Tracker');
    if (kinds.has('object_counter_line')) peripherals.push('Tripwire Counter');
    if (kinds.has('http_webhook_post')) peripherals.push('HTTP Webhook');

    for (const n of nodes) {
      const p = n.data.params || {};
      if (n.data.kind === 'pwm_servo_tracker') {
        const gp = Number(p.gpioPin ?? 2);
        peripherals.push(`Servo (GPIO${gp})`);
        addGpio(gp, 'LEDC Servo PWM');
      } else if (n.data.kind === 'buzzer_led_alert') {
        const gp = Number(p.gpioPin ?? 4);
        peripherals.push(`Alert (GPIO${gp})`);
        addGpio(gp, 'Buzzer/LED Alert');
      } else if (n.data.kind === 'gpio_trigger') {
        const gp = Number(p.gpioPin ?? 3);
        peripherals.push(`Trigger (GPIO${gp})`);
        addGpio(gp, 'GPIO Trigger');
      } else if (n.data.kind === 'sd_card_logger') {
        const cs = Number(p.csPin ?? 21);
        peripherals.push(`microSD SPI (CS GPIO${cs})`);
        addGpio(cs, 'SD SPI CS');
        addGpio(7, 'SPI SCK');
        addGpio(8, 'SPI MISO');
        addGpio(9, 'SPI MOSI');
      }
    }

    return {
      activePeripherals: Array.from(new Set(peripherals)),
      gpioUsageMap: gpioMap,
    };
  }, [graph, config.sensor, config.transport]);

  const activePinInfo = HEADER_PINS.find((p) => p.id === selectedPin);
  const activePinRoles = activePinInfo?.gpio ? gpioUsageMap.get(activePinInfo.gpio) : undefined;

  // Canvas viewBox: 0 0 360 465
  // OV5647 camera sits at top (Y: 10..114) with straight white FPC ribbon entering top CSI (Y: 178)
  // Grove Vision AI V2 sits Y: 178..417 with USB-C facing DOWN (tip Y: ~428)
  // 2x7 Header pins span Y: 303.5..400.7 (step 16.2px)
  const getPinY = (idx: number) => 303.5 + idx * 16.2;

  const getVisualSide = (pin: PinDef): 'left' | 'right' => {
    if (side === 'back') return pin.backSide;
    return pin.backSide === 'left' ? 'right' : 'left';
  };

  return (
    <div className="flex flex-col h-full bg-white border-r border-[#E1DFDD] select-none">
      {/* Header Toolbar */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#E1DFDD] bg-[#FAF9F8]">
        <span className="text-[12px] font-semibold text-[#201F1E] truncate">
          Device Preview & Pinout
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSide((s) => (s === 'front' ? 'back' : 'front'))}
            className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium transition-colors whitespace-nowrap ${
              side === 'back'
                ? 'bg-[#0078D4] text-white border-[#005A9E]'
                : 'bg-[#EFF6FC] text-[#005A9E] border-[#C7E0F4] hover:bg-[#DEECF9]'
            }`}
            title="Flip board: Front (HX6538 + Top CSI + USB-C Down) ↔ Back (XIAO ESP32S3 Mounted)"
          >
            <FlipHorizontal2 className="w-3 h-3" />
            <span>{side === 'front' ? 'Flip: Back' : 'Flip: Front'}</span>
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.35, Number((z + 0.1).toFixed(2))))}
            title="Zoom In"
            className="p-1 rounded hover:bg-[#EDEBE9] text-[#323130]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.85, Number((z - 0.1).toFixed(2))))}
            title="Zoom Out"
            className="p-1 rounded hover:bg-[#EDEBE9] text-[#323130]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setSide('back');
            }}
            title="Reset View"
            className="p-1 rounded hover:bg-[#EDEBE9] text-[#323130]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Hardware Photo Assembly + Pinout Stage */}
      <div className="relative flex-1 min-h-[300px] bg-white overflow-auto flex flex-col items-center justify-center p-1.5">
        <div className="w-full flex items-center justify-between px-1.5 pb-1 text-[10px]">
          <span className="font-medium text-[#605E5C]">
            {side === 'front'
              ? 'Front · HX6538 · Top CSI · USB-C ↓'
              : 'Back · XIAO ESP32S3 Mounted · USB-C ↓'}
          </span>
          <button
            type="button"
            onClick={onToggleTransport}
            className="px-1.5 py-0.5 rounded border border-[#C7E0F4] bg-[#EFF6FC] text-[#005A9E] font-mono-tabular font-semibold hover:bg-[#DEECF9]"
            title="Click to switch UART / I2C transport"
          >
            {config.transport === 'uart' ? `UART ${config.baudRate}` : 'I2C 400kHz'}
          </button>
        </div>

        <div
          className="w-full flex-1 flex items-center justify-center transition-transform duration-200"
          style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
        >
          <svg
            viewBox="0 0 360 465"
            className="w-full h-full max-h-[425px]"
            role="img"
            aria-label={`Grove Vision AI Module V2 ${side} hardware assembly with OV5647 camera and XIAO ESP32S3`}
          >
            <defs>
              {/* Trim camera + straight white FPC ribbon cleanly at top CSI slot (Front) or behind top PCB edge (Back) */}
              <clipPath id="clipCamAssembly">
                <rect x="0" y="0" width="360" height={side === 'front' ? 187 : 179} />
              </clipPath>

              {/* Left half of Grove V2 photo (Front PCB) */}
              <clipPath id="clipGroveFront">
                <rect x="68" y="80" width="174" height="340" />
              </clipPath>

              {/* Right half of Grove V2 photo (Back PCB) */}
              <clipPath id="clipGroveBack">
                <rect x="256" y="76" width="179" height="346" />
              </clipPath>

              {/* Clean silhouette clip for mounted XIAO ESP32S3 so silver RF shield stays crisp & opaque */}
              <clipPath id="clipXiaoBoard">
                <rect x="65" y="48" width="241" height="305" rx="26" />
                <rect x="124" y="40" width="124" height="65" rx="8" />
              </clipPath>
            </defs>

            {/* ================= OV5647 CAMERA + STRAIGHT WHITE FPC RIBBON AT TOP ================= */}
            <g id="ov5647-top-assembly" clipPath="url(#clipCamAssembly)">
              {side === 'front' ? (
                <g transform="translate(180, 10) scale(0.31) translate(-398, -57)">
                  <image
                    href={IMG_CAMERA_OV5647_FRONT}
                    x="0"
                    y="0"
                    width="800"
                    height="800"
                    style={{ mixBlendMode: 'multiply' }}
                  />
                </g>
              ) : (
                <g transform="translate(180, 13) scale(0.415) translate(-246, -77)">
                  <image
                    href={IMG_CAMERA_OV5647_BACK}
                    x="0"
                    y="0"
                    width="480"
                    height="480"
                    style={{ mixBlendMode: 'multiply' }}
                  />
                </g>
              )}
            </g>

            {/* Subtle top annotation for OV5647 */}
            <text
              x="244"
              y="52"
              fontSize="7"
              fill="#605E5C"
              fontFamily="JetBrains Mono, monospace"
            >
              OV5647
            </text>
            <text
              x="244"
              y="62"
              fontSize="6.2"
              fill="#8A8886"
              fontFamily="JetBrains Mono, monospace"
            >
              MIPI CSI-2
            </text>
            <line
              x1="231"
              y1="54"
              x2="241"
              y2="54"
              stroke="#C8C6C4"
              strokeWidth="0.9"
            />

            {/* ================= GROVE VISION AI V2 BOARD (USB-C FACING DOWN) ================= */}
            {side === 'front' ? (
              <g id="grove-vision-front-photo">
                <g transform="translate(180, 178) scale(0.78) rotate(180) translate(-154.5, -407)">
                  <image
                    href={IMG_GROVE_VISION_V2}
                    x="0"
                    y="0"
                    width="500"
                    height="500"
                    clipPath="url(#clipGroveFront)"
                    style={{ mixBlendMode: 'multiply' }}
                  />
                </g>

                {/* Interactive transparent pin hotspots aligned to Front gold pads */}
                {HEADER_PINS.map((pin) => {
                  const y = getPinY(pin.index);
                  const visSide = getVisualSide(pin);
                  const x = visSide === 'left' ? 130.5 : 229.5;
                  const isSel = selectedPin === pin.id;
                  return (
                    <g
                      key={pin.id}
                      onClick={() => onSelectPin(pin.id)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={x}
                        cy={y}
                        r={isSel ? 5.2 : 4.2}
                        fill={isSel ? 'rgba(0,120,212,0.35)' : 'transparent'}
                        stroke={isSel ? '#0078D4' : 'transparent'}
                        strokeWidth="1.4"
                      />
                    </g>
                  );
                })}
              </g>
            ) : (
              <g id="grove-vision-back-photo-with-xiao">
                {/* Base Grove Vision AI V2 Back PCB (microSD + Grove logo top half, 2x7 header + JST + USB-C down) */}
                <g transform="translate(180, 178) scale(0.78) rotate(180) translate(-343.5, -409)">
                  <image
                    href={IMG_GROVE_VISION_V2}
                    x="0"
                    y="0"
                    width="500"
                    height="500"
                    clipPath="url(#clipGroveBack)"
                    style={{ mixBlendMode: 'multiply' }}
                  />
                </g>

                {/* Mounted XIAO ESP32S3 over Back 2x7 Female Headers (USB-C pointing DOWN) */}
                <g transform="translate(180, 352) scale(0.465) rotate(180) translate(-185, -211)">
                  <image
                    href={IMG_XIAO_ESP32S3}
                    x="0"
                    y="0"
                    width="379"
                    height="379"
                    clipPath="url(#clipXiaoBoard)"
                  />
                </g>

                {/* Interactive hotspots on XIAO 14 castellated pads */}
                {HEADER_PINS.map((pin) => {
                  const y = getPinY(pin.index);
                  const visSide = getVisualSide(pin);
                  const x = visSide === 'left' ? 129.8 : 230.2;
                  const isSel = selectedPin === pin.id;
                  return (
                    <g
                      key={pin.id}
                      onClick={() => onSelectPin(pin.id)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={x}
                        cy={y}
                        r={isSel ? 5.2 : 4.2}
                        fill={isSel ? 'rgba(0,120,212,0.35)' : 'transparent'}
                        stroke={isSel ? '#0078D4' : 'transparent'}
                        strokeWidth="1.4"
                      />
                    </g>
                  );
                })}
              </g>
            )}

            {/* USB-C Down Label */}
            <text
              x="180"
              y="445"
              textAnchor="middle"
              fontSize="7.2"
              fill="#605E5C"
              fontFamily="JetBrains Mono, monospace"
            >
              USB-C (5V / WebSerial)
            </text>

            {/* ================= ALL 14 INTERACTIVE PINOUT CALLOUT LABELS ================= */}
            {HEADER_PINS.map((pin) => {
              const y = getPinY(pin.index);
              const visSide = getVisualSide(pin);
              const isSelected = selectedPin === pin.id;
              const isBoundByGraph = Boolean(pin.gpio && gpioUsageMap.has(pin.gpio));
              const colors = getPinBadgeColors(pin, config.transport, isSelected, isBoundByGraph);
              const badgeWidth = 76;
              const badgeHeight = 13;
              const badgeX = visSide === 'left' ? 6 : 360 - badgeWidth - 6;
              const lineStartX = visSide === 'left' ? badgeX + badgeWidth : badgeX;
              const padX = visSide === 'left' ? 127 : 233;

              return (
                <g
                  key={`lbl_${pin.id}`}
                  onClick={() => onSelectPin(pin.id)}
                  className="cursor-pointer"
                >
                  <line
                    x1={lineStartX}
                    y1={y}
                    x2={padX}
                    y2={y}
                    stroke={colors.line}
                    strokeWidth={isSelected ? 1.5 : isBoundByGraph ? 1.25 : 0.95}
                    strokeDasharray={pin.activeWhen || isBoundByGraph ? undefined : '2 1.5'}
                  />
                  <rect
                    x={badgeX}
                    y={y - badgeHeight / 2}
                    width={badgeWidth}
                    height={badgeHeight}
                    rx={2.5}
                    fill={colors.bg}
                    stroke={colors.border}
                    strokeWidth={isSelected || isBoundByGraph ? 1.3 : 0.8}
                  />
                  <text
                    x={badgeX + badgeWidth / 2}
                    y={y + 2.6}
                    textAnchor="middle"
                    fontSize="7"
                    fontWeight={isSelected || pin.activeWhen || isBoundByGraph ? '700' : '500'}
                    fill={colors.text}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {pin.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Selected Pin Detail Strip */}
      {activePinInfo && (
        <div className="px-3 py-1.5 bg-[#EFF6FC] border-t border-[#C7E0F4] text-[11px] text-[#005A9E]">
          <span className="font-mono-tabular font-semibold">{activePinInfo.label}:</span>{' '}
          {activePinInfo.description}
          {activePinRoles && activePinRoles.length > 0 && (
            <span className="ml-1 font-semibold text-[#0F766E]">
              · Active: {activePinRoles.join(', ')}
            </span>
          )}
        </div>
      )}

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 border-t border-[#E1DFDD] bg-white text-[10px] text-[#605E5C]">
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-[#16A34A]" /> GPIO
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-[#0078D4]" /> Active / Comm
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-[#D97706]" /> Analog
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-[#323130]" /> GND
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-[#D13438]" /> Power
        </span>
      </div>

      {/* Resources Inspector Card */}
      <div className="p-3 border-t border-[#E1DFDD] bg-[#FAF9F8]">
        <div className="text-[12px] font-semibold text-[#201F1E] mb-2">Resources</div>
        <div className="space-y-1.5 text-[11px]">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[#605E5C] shrink-0">SoC:</span>
            <span className="text-[#201F1E] text-right font-medium">
              Himax HX6538
              <span className="block text-[10px] text-[#605E5C] font-normal">
                (Cortex-M55 + Ethos-U55 NPU)
              </span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#605E5C]">MCU:</span>
            <span className="text-[#201F1E] font-medium font-mono-tabular">ESP32-S3R8</span>
          </div>
          <div className="pt-1">
            <div className="text-[#605E5C] mb-1">Active Peripherals:</div>
            <div className="flex flex-wrap gap-1">
              {activePeripherals.map((item) => (
                <span
                  key={item}
                  className="px-1.5 py-0.5 text-[10px] rounded bg-[#EFF6FC] text-[#005A9E] border border-[#C7E0F4]"
                >
                  {item}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
