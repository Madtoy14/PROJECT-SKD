/**
 * ProfileCharts — lazy-loaded to split chart.js (~630KB) from main bundle.
 * ponytail: pass ChartData types when chart.js types imported here; for now `object` is enough.
 */
import {
  Chart as ChartJS,
  RadialLinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend,
  CategoryScale,
  LinearScale,
  Title,
} from 'chart.js';
import { Radar, Line } from 'react-chartjs-2';

ChartJS.register(
  RadialLinearScale, PointElement, LineElement, Filler,
  Tooltip, Legend, CategoryScale, LinearScale, Title
);

interface Props {
  radarData: object;
  radarOptions: object;
  lineData: object;
  lineOptions: object;
}

export default function ProfileCharts({ radarData, radarOptions, lineData, lineOptions }: Props) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 sm:gap-6 items-start">
      <div className="flex flex-col rounded-2xl bg-surface-subtle/60 border border-border/70 p-3.5 sm:p-4">
        <h4 className="text-[11px] font-bold tracking-wider uppercase text-amber-700 mb-2">
          SKD Balance AI
        </h4>
        <div className="w-full h-[195px]">
          <Radar data={radarData as any} options={radarOptions as any} />
        </div>
      </div>
      <div className="flex flex-col rounded-2xl bg-surface-subtle/60 border border-border/70 p-3.5 sm:p-4">
        <h4 className="text-[11px] font-bold tracking-wider uppercase text-emerald-700 mb-2">
          Trend Skor (7 Hari)
        </h4>
        <div className="w-full h-[195px]">
          <Line data={lineData as any} options={lineOptions as any} />
        </div>
      </div>
    </div>
  );
}
