#!/usr/bin/env node

/**
 * 测试 Node.js Sidecar 的 stdio 通信
 *
 * 使用方法:
 * node test-sidecar.js
 */

import { spawn } from 'child_process';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('[Test] Starting sidecar test...\n');

// 启动 sidecar
const sidecar = spawn('node', [
  '--import', 'tsx',
  path.join(__dirname, 'index.ts')
], {
  stdio: ['pipe', 'pipe', 'pipe']
});

let messageCounter = 0;

// 监听 stdout (sidecar 输出)
sidecar.stdout.on('data', (data) => {
  const lines = data.toString().split('\n');

  for (const line of lines) {
    if (!line.trim()) continue;

    try {
      const message = JSON.parse(line);
      console.log('[Test] Received message:', JSON.stringify(message, null, 2));

      // 如果收到 ready 事件，发送 ping 请求
      if (message.method === 'sidecar.ready') {
        console.log('\n[Test] Sidecar is ready, sending ping...\n');
        sendMessage({
          id: 'test_ping',
          type: 'request',
          method: 'ping',
        });
      }

      // 如果收到 ping 响应，发送 initialize 请求
      if (message.id === 'test_ping' && message.type === 'response') {
        console.log('\n[Test] Ping successful! Sending initialize...\n');
        sendMessage({
          id: 'test_init',
          type: 'request',
          method: 'initialize',
          params: {
            cwd: path.resolve(__dirname, '../..')  // copilot-app 根目录
          }
        });
      }

      // 如果收到 initialize 响应，发送 list_agents 请求
      if (message.id === 'test_init' && message.type === 'response') {
        console.log('\n[Test] Initialize successful! Listing agents...\n');
        sendMessage({
          id: 'test_list',
          type: 'request',
          method: 'list_agents',
        });
      }

      // 如果收到 list_agents 响应，测试完成
      if (message.id === 'test_list' && message.type === 'response') {
        console.log('\n[Test] All tests passed! ✅\n');
        setTimeout(() => {
          sidecar.kill();
          process.exit(0);
        }, 1000);
      }

    } catch (e) {
      console.log('[Test] Non-JSON output:', line);
    }
  }
});

// 监听 stderr
sidecar.stderr.on('data', (data) => {
  console.error('[Sidecar stderr]', data.toString());
});

// 监听进程退出
sidecar.on('exit', (code) => {
  console.log(`\n[Test] Sidecar exited with code ${code}`);
  process.exit(code || 0);
});

// 发送消息到 sidecar
function sendMessage(message) {
  const json = JSON.stringify(message);
  console.log('[Test] Sending:', json);
  sidecar.stdin.write(json + '\n');
}

// 处理测试进程退出
process.on('SIGINT', () => {
  console.log('\n[Test] Received SIGINT, stopping...');
  sidecar.kill();
  process.exit(0);
});

// 超时保护 (30 秒)
setTimeout(() => {
  console.error('\n[Test] Timeout! Test did not complete in 30 seconds.');
  sidecar.kill();
  process.exit(1);
}, 30000);
