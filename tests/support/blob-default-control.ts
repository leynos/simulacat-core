/**
 * @file Samples the missing-content default for fixture-determinism.test.ts.
 * Run in a child process because the schema captures the shared Faker method
 * at import time and reseeding it in the parent would affect unrelated tests.
 */
import {faker} from '@faker-js/faker';
import {githubBlobSchema} from '../../src/store/entities/blob.ts';
import {propertyTestSeed} from './property-test-seed.ts';

faker.seed(propertyTestSeed);
const blob = {owner: 'acme', repo: 'widgets', path: 'README'};
const samples = Array.from({length: 2}, () => githubBlobSchema.parse(blob).content);
process.stdout.write(JSON.stringify(samples));
