idf_component_register(
  SRCS "main.cpp" "can.cpp" "board.cpp" "net.cpp" "settings.cpp"
  PRIV_REQUIRES core console driver esp_adc esp_driver_gpio esp_driver_twai esp_driver_usb_serial_jtag
                esp_app_format esp_event esp_http_client esp_netif esp_timer esp_wifi mbedtls nvs_flash)
