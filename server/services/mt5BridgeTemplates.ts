/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Re-exports shared MT5 bridge templates for server routes and tests.
 */

export {
  type Mt5BridgeFileName,
  type Mql5EaOptions,
  buildRequirementsTxt,
  buildPythonBridgeScript,
  buildMql5EaScript,
  getMt5BridgeFile,
} from '../../src/utils/mt5BridgeTemplates.ts';
