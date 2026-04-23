#!/usr/bin/env python3
"""
HyperLiquid L1 Action Signer
Called by Node.js agent to sign actions with correct msgpack + keccak256 + EIP-712.
Usage: echo '{"action":{...},"privateKey":"..."}' | python3 sign_action.py
"""
import sys, json, msgpack
from eth_account import Account
from eth_account.messages import encode_typed_data

def build_action_bytes(action, nonce):
    data = msgpack.packb(action)
    data += nonce.to_bytes(8, 'big')
    data += b'\x00'  # no vault address
    return data

def sign_action(action_json, private_key):
    action = json.loads(action_json)
    nonce = int(action.get('_nonce', 0))
    
    # Remove internal nonce key
    if '_nonce' in action:
        del action['_nonce']
    
    action_bytes = build_action_bytes(action, nonce)
    
    # Build EIP-712 domain and types
    domain = {
        "name": "Exchange",
        "version": "1",
        "chainId": 1337,
        "verifyingContract": "0x0000000000000000000000000000000000000000"
    }
    types = {
        "Agent": [
            {"name": "source", "type": "string"},
            {"name": "connectionId", "type": "bytes32"}
        ]
    }
    
    # Hash and create phantom agent
    from eth_hash.auto import keccak
    hash_bytes = keccak(action_bytes)
    phantom_agent = {
        "source": "b",  # testnet
        "connectionId": hash_bytes
    }
    
    # Sign
    account = Account.from_key(private_key)
    structured_data = encode_typed_data(domain=domain, types=types, message=phantom_agent)
    signed = account.sign_message(structured_data)
    
    return json.dumps({
        "r": hex(signed.r),
        "s": hex(signed.s),
        "v": signed.v
    })

if __name__ == "__main__":
    try:
        input_data = json.loads(sys.stdin.read())
        result = sign_action(input_data["action"], input_data["privateKey"])
        print(result)
    except Exception as e:
        print(json.dumps({"error": str(e)}), file=sys.stderr)
        sys.exit(1)
