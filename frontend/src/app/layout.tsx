import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Aquaculture IoT Control Suite | Smart Pond SCADA & Economics',
  description:
    'Industrial aquaculture SCADA dashboard featuring dual-aerator 5-tier priority arbitration, safety-interlocked feeder calibration, water-quality telemetry, and trapezoidal cycle economics.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#060a12] text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
