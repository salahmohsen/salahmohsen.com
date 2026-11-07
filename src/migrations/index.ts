import * as migration_20261107_101621_initial from './20261107_101621_initial';

export const migrations = [
  {
    up: migration_20261107_101621_initial.up,
    down: migration_20261107_101621_initial.down,
    name: '20261107_101621_initial'
  },
];
