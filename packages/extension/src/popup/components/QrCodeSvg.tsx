import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

interface QrCodeSvgProps {
  value: string;
  size?: number;
}

/** Renders a crisp scannable SVG QR code offline using qrcode-generator */
export function QrCodeSvg({ value, size = 148 }: QrCodeSvgProps) {
  const pathData = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    const cells: string[] = [];

    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (qr.isDark(row, col)) {
          cells.push(`M${col},${row}h1v1h-1z`);
        }
      }
    }

    return {
      count,
      d: cells.join(''),
    };
  }, [value]);

  const quietZone = 2;
  const viewSize = pathData.count + quietZone * 2;

  return (
    <div className="qr-frame" title={value}>
      <svg
        width={size}
        height={size}
        viewBox={`-${quietZone} -${quietZone} ${viewSize} ${viewSize}`}
        shapeRendering="crispEdges"
        aria-label="QR-код для быстрого подключения Telegram"
      >
        <rect
          x={-quietZone}
          y={-quietZone}
          width={viewSize}
          height={viewSize}
          fill="#ffffff"
        />
        <path d={pathData.d} fill="#0f172a" />
      </svg>
    </div>
  );
}
