export type SeasonName = 'Spring' | 'Summer' | 'Autumn' | 'Winter';

export class ClimateSystem {
  /** 10-minute full cycle at 60 ticks/sec = 36,000 ticks */
  cycleTicks = 36000;
  elapsedTicks = 0;

  /** Ambient outdoor temperature in °C (-30 to +30) */
  ambientTemp = 15;
  season: SeasonName = 'Spring';
  /** Wind velocity (-1.0 West to +1.0 East) */
  wind = 0.25;

  reset(): void {
    this.elapsedTicks = 0;
    this.updateValues();
  }

  step(): void {
    this.elapsedTicks++;
    this.updateValues();
  }

  private updateValues(): void {
    const phase = (this.elapsedTicks % this.cycleTicks) / this.cycleTicks;
    const rad = phase * Math.PI * 2;
    this.ambientTemp = Math.sin(rad + Math.PI / 6) * 30;

    if (phase < 0.25) this.season = 'Summer';
    else if (phase < 0.5) this.season = 'Autumn';
    else if (phase < 0.75) this.season = 'Winter';
    else this.season = 'Spring';

    const baseWind = Math.sin(rad * 2.3) * 0.55;
    const gust = Math.sin(this.elapsedTicks * 0.0035) * 0.35;
    this.wind = Math.max(-1, Math.min(1, baseWind + gust));
  }

  getPrecipitationType(): 'RAIN' | 'SNOW' {
    return this.ambientTemp < 0 ? 'SNOW' : 'RAIN';
  }

  getWindLabel(): string {
    const speed = Math.round(Math.abs(this.wind) * 30);
    const dir = this.wind >= 0 ? 'E →' : '← W';
    return `${dir} ${speed} km/h`;
  }
}
