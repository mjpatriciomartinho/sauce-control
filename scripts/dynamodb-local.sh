#!/bin/sh
# DynamoDB Local for development and the contract tests, in memory on port 8000. Downloads it once into .dynamodb-local/
# (ignored by git) and checks AWS's published SHA-256 before using it. Needs Java 17 or newer: JAVA_HOME, or Homebrew's openjdk.
#
#   pnpm dynamodb:local                       (leave running in its own terminal)
#   AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local AWS_REGION=eu-west-1 DYNAMODB_ENDPOINT=http://localhost:8000 \
#     pnpm dynamodb:table create sauce-control-test --no-ttl
#   ... DYNAMODB_TEST_TABLE=sauce-control-test pnpm test:dynamodb
set -eu
cd "$(dirname "$0")/.."
DIR=.dynamodb-local
BASE=https://d1ni2b6xgvw0s0.cloudfront.net/v2.x
JAVA="${JAVA_HOME:-/opt/homebrew/opt/openjdk}/bin/java"
[ -x "$JAVA" ] || JAVA=java

if [ ! -f "$DIR/DynamoDBLocal.jar" ]; then
  mkdir -p "$DIR"
  curl -sSfL -o "$DIR/dynamodb_local_latest.tar.gz" "$BASE/dynamodb_local_latest.tar.gz"
  curl -sSfL -o "$DIR/dynamodb_local_latest.tar.gz.sha256" "$BASE/dynamodb_local_latest.tar.gz.sha256"
  expected=$(awk '{print $1}' "$DIR/dynamodb_local_latest.tar.gz.sha256")
  actual=$(shasum -a 256 "$DIR/dynamodb_local_latest.tar.gz" | awk '{print $1}')
  if [ "$expected" != "$actual" ]; then echo "DynamoDB Local download does not match AWS's checksum; not using it." >&2; exit 1; fi
  tar -xzf "$DIR/dynamodb_local_latest.tar.gz" -C "$DIR"
fi
cd "$DIR"
exec "$JAVA" -Djava.library.path=./DynamoDBLocal_lib -jar DynamoDBLocal.jar -inMemory -port 8000
