import React from 'react';

interface PrintSheetPortalProps {
  printDataUrl: string;
  copies: number;
  widthIn: number;
  heightIn: number;
}

export const PrintSheetPortal: React.FC<PrintSheetPortalProps> = ({
  printDataUrl,
  copies,
  widthIn,
  heightIn,
}) => {
  if (!printDataUrl) return null;

  const copyIndices = Array.from({ length: Math.max(1, copies) }, (_, i) => i);

  return (
    <div className="print-only-root hidden">
      <style>{`@page { size: ${widthIn}in ${heightIn}in; margin: 0; }`}</style>
      {copyIndices.map((idx) => (
        <div
          key={idx}
          className="print-page-sheet"
          style={{
            width: `${widthIn}in`,
            height: `${heightIn}in`,
          }}
        >
          <img
            src={printDataUrl}
            alt={`Physical copy ${idx + 1}`}
            style={{
              width: `${widthIn}in`,
              height: `${heightIn}in`,
              display: 'block',
              objectFit: 'contain',
            }}
          />
        </div>
      ))}
    </div>
  );
};
