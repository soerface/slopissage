// A few numbers in Prometheus' text format, see "Statistik" in README.md.

const labelText = (labels) => {
  const parts = Object.entries(labels).map(([key, value]) => `${key}="${value}"`);
  return parts.length ? `{${parts.join(',')}}` : '';
};

class Counter {
  constructor(name, help) {
    Object.assign(this, { name, help, values: new Map() });
  }

  add(amount = 1, labels = {}) {
    const key = labelText(labels);
    this.values.set(key, (this.values.get(key) ?? 0) + amount);
  }

  text() {
    const values = this.values.size ? this.values : new Map([['', 0]]);
    return [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`, ...[...values].map(([labels, v]) => `${this.name}${labels} ${v}`)];
  }
}

class Gauge {
  constructor(name, help, read) {
    Object.assign(this, { name, help, read });
  }

  text() {
    return [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} gauge`, `${this.name} ${Number(this.read())}`];
  }
}

class Histogram {
  constructor(name, help, bounds) {
    Object.assign(this, { name, help, bounds, counts: bounds.map(() => 0), count: 0, sum: 0 });
  }

  observe(value) {
    this.bounds.forEach((bound, i) => (this.counts[i] += value <= bound));
    this.count++;
    this.sum += value;
  }

  text() {
    const { name } = this;
    return [
      `# HELP ${name} ${this.help}`,
      `# TYPE ${name} histogram`,
      ...this.bounds.map((bound, i) => `${name}_bucket{le="${bound}"} ${this.counts[i]}`),
      `${name}_bucket{le="+Inf"} ${this.count}`,
      `${name}_sum ${this.sum}`,
      `${name}_count ${this.count}`,
    ];
  }
}

export class Metrics {
  constructor() {
    this.pictures = new Counter('slopissage_pictures_total', 'Ordered pictures by quality and result.');
    this.painting = new Counter('slopissage_painting_seconds_total', 'Time that painters have spent on pictures.');
    this.wait = new Histogram('slopissage_queue_seconds', 'How long pictures waited for a painter.', [1, 5, 15, 30, 60, 120, 300]);
    this.rooms = new Counter('slopissage_rooms_opened_total', 'Opened rooms.');
    this.games = new Counter('slopissage_games_started_total', 'Started games.');
    this.refused = new Counter('slopissage_refused_total', 'Requests refused because of a limit.');
    this.gauges = [];
  }

  gauge(name, help, read) {
    this.gauges.push(new Gauge(name, help, read));
  }

  text() {
    const all = [this.pictures, this.painting, this.wait, this.rooms, this.games, this.refused, ...this.gauges];
    return `${all.flatMap((metric) => metric.text()).join('\n')}\n`;
  }
}
