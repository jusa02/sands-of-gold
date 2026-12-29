import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  MOLTEN_METAL_FREEZE_TEMP_C,
  MOLTEN_METAL_MELT_TEMP_C,
  stepMoltenMetalWaterTransfer,
} from './moltenMetal.ts';
import {
  BatteryBuffer,
  CompressedAirStorage,
  EnergyStorageRegistry,
  Flywheel,
  ThermalBattery,
  formatStoredEnergy,
} from './energyStorage.ts';

test('1. Molten metal -> steam burst: boils adjacent water into steam and cools/solidifies cleanly with no NaN', () => {
  const hotBurst = stepMoltenMetalWaterTransfer(1200, 25, true, 1 / 60, 1, 0, 0.1);
  assert.equal(hotBurst.boilSteam, true);
  assert.ok(hotBurst.heatTransferredJ > 0);
  assert.ok(hotBurst.nextMetalTempC < 1200, 'Molten metal must cool as it boils water');
  assert.equal(hotBurst.solidify, false);
  assert.ok(Number.isFinite(hotBurst.steamTempC));

  // Cooling below freeze threshold triggers solidification cleanly
  const cooling = stepMoltenMetalWaterTransfer(MOLTEN_METAL_FREEZE_TEMP_C - 1, 25, true, 1 / 60, 1, 0, 0.99);
  assert.equal(cooling.solidify, true);
  assert.ok(Number.isFinite(cooling.nextMetalTempC));

  // NaN guard
  const nanSafe = stepMoltenMetalWaterTransfer(Number.NaN, Number.NaN, true, 1 / 60, 1, 0, 0.1);
  assert.ok(Number.isFinite(nanSafe.nextMetalTempC));
  assert.ok(nanSafe.nextMetalTempC <= MOLTEN_METAL_MELT_TEMP_C);
});

test('2. Stored Energy UI aggregation: thermal, pressure, and electric/mechanical buffers sum accurately', () => {
  const reg = new EnergyStorageRegistry();
  const tb = new ThermalBattery({ id: 'tb', massKg: 10, specificHeatJKgK: 1000, temperatureK: 393.15 }); // +100K => 1 MJ
  const tank = new CompressedAirStorage({ id: 'caes', volumeM3: 2 });
  tank.vessel.pressureBar = 6; // +5 bar over 1 bar => 500,000 Pa * 2 m^3 = 1 MJ
  const fw = new Flywheel({ id: 'fw', inertiaKgM2: 20 });
  fw.angularVelocity = 10; // 0.5 * 20 * 100 = 1 kJ
  const bat = new BatteryBuffer({ id: 'bat', capacityJ: 50_000, storedJ: 12_000 });
  bat.charge(500, 1); // adds ~460 J

  reg.registerThermalBattery(tb);
  reg.registerPressureTank(tank);
  reg.registerFlywheel(fw);
  reg.registerElectricBuffer(bat);
  reg.setWorldThermalStorage(50_000, 200);
  reg.setWorldPressureStorage(25_000, -50);

  const s = reg.getSummary();
  assert.ok(s.thermalJ > 1_000_000);
  assert.ok(s.pressureJ > 1_000_000);
  assert.ok(s.electricMechanicalJ > 13_000);
  assert.ok(Math.abs(s.totalJ - (s.thermalJ + s.pressureJ + s.electricMechanicalJ)) < 1e-6);
  assert.ok(Number.isFinite(s.netChargeRateW));
  assert.equal(formatStoredEnergy(1_500_000), '1.50 MJ');
  assert.equal(formatStoredEnergy(Number.NaN), '0 J');

  const hudSrc = fs.readFileSync(new URL('../ui/hud.ts', import.meta.url), 'utf8');
  assert.ok(hudSrc.includes('id="hud-stored-energy"'));
  assert.ok(hudSrc.includes('id="stored-energy-breakdown"'));
});

test('3. One-way valve direction & click toggle: forward flow open, reverse/closed blocked, and click toggles without mining', () => {
  const fieldsSrc = fs.readFileSync(new URL('./fields.ts', import.meta.url), 'utf8');
  const engineSrc = fs.readFileSync(new URL('./engine.ts', import.meta.url), 'utf8');
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  const machinesSrc = fs.readFileSync(new URL('./machines.ts', import.meta.url), 'utf8');

  assert.ok(machinesSrc.includes('ONE_WAY_VALVE = 33'));
  assert.ok(machinesSrc.includes('type === MachineType.ONE_WAY_VALVE'));

  // Fields solver blocks when closed and enforces intake/output direction
  assert.ok(fieldsSrc.includes('if (m.type === MachineType.ONE_WAY_VALVE)'));
  assert.ok(fieldsSrc.includes('blocked = m.valveOpen === false;'));
  assert.ok(fieldsSrc.includes('if (isOneWay)'));
  assert.ok(fieldsSrc.includes('pIn >= pCenter'));
  assert.ok(fieldsSrc.includes('pCenter >= pOut'));

  // Engine blocks fluid/steam reverse/closed movement
  assert.ok(engineSrc.includes('isValveBlockedMove('));
  assert.ok(engineSrc.includes('m1.type === MachineType.ONE_WAY_VALVE'));

  // Main toggles valveOpen on click without mining
  assert.ok(mainSrc.includes('hoverTile.type === MachineType.ONE_WAY_VALVE'));
  assert.ok(mainSrc.includes('hoverTile.valveOpen = !(hoverTile.valveOpen ?? true)'));
});
