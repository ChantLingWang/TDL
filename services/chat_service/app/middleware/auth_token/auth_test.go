package auth_token

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestExtractAuthHeader(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name    string
		headers map[string]string
		want    string
	}{
		{"authorization", map[string]string{"Authorization": "Bearer http-token"}, "Bearer http-token"},
		{"ws subprotocol", map[string]string{"Sec-WebSocket-Protocol": "access_token, ws-token"}, "Bearer ws-token"},
		{"query token ignored", nil, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest("GET", "/api/v1/ws?token=query-token", nil)
			for k, v := range tc.headers {
				c.Request.Header.Set(k, v)
			}
			if got := extractAuthHeader(c); got != tc.want {
				t.Fatalf("extractAuthHeader() = %q, want %q", got, tc.want)
			}
		})
	}
}
