from django.test import SimpleTestCase

from .views.GemProductSpecs import AIO_CATEGORY, _aio_directory_fields

# GeM's newer "All in One Personal Computers" category (AXL-AIO0006-9122).
NEW_PAIRS = [
    ["Processor Number", "Intel Core i5-14400"],
    ["System Memory (RAM) Technology", "DDR4"],
    ["Installed System Memory (RAM) (GB)", "16"],
    ["Primary Storage Type", "NVMe SSD"],
    ["Primary Solid State Storage Capacity (GB)", "512"],
    ["Integrated Display Diagonal Screen Size (cm)", "58.1 to 63"],
    ["Wireless LAN Standard", "Wi-Fi 6/IEEE 802.11ax"],
    ["Bluetooth Version", "Bluetooth 5.1"],
    ["Keyboard and Mouse Connectivity", "Wired Keyboard + Wired Mouse"],
    ["Other I/O Ports (Minimum Number Provided)", "1 x HDMI,1 x DisplayPort"],
    ["Factory Preloaded Operating System", "Windows 11 Professional"],
]

OLD_PAIRS = [
    ["Processor Number", "Intel Core i5-12400"],
    ["RAM Size (GB)", "32"],
    ["Type of RAM", "DDR4"],
    ["Storage Capacity (in GB)", "1024"],
    ["Type of Storage Installed with the System", "SATA SSD"],
    ["Display Size - Diagonal (in Inches)", '58.1 - 63 (22.87" - 24.8")'],
    ["Type of In-built Wireless Connectivity", "Wi-Fi 5 (802.11ac) + Bluetooth 4.2"],
    ["Operating System (Factory Preloaded with Certification)", "Windows 11 Professional"],
]


class AioGemCategoryTests(SimpleTestCase):
    def test_both_gem_aio_categories_go_to_the_aio_directory(self):
        self.assertTrue(AIO_CATEGORY.match("All in One PC (V2)"))
        self.assertTrue(AIO_CATEGORY.match("All in One Personal Computers"))
        self.assertFalse(AIO_CATEGORY.match("Entry and Mid Level Desktop Computer"))

    def test_new_category_labels_fill_the_directory_fields(self):
        specs, summary = _aio_directory_fields(NEW_PAIRS)
        self.assertEqual(summary, {
            "processor": "Intel Core i5 14400", "ram": "16GB DDR4",
            "storage": "512 GB NVMe SSD", "os": "Windows 11 Professional",
        })
        self.assertEqual(specs["Screen Size"], "22.87 to 24.8 inch")
        self.assertEqual(specs["WiFi Bluetooth"], "Wi-Fi 6/IEEE 802.11ax + Bluetooth 5.1")
        self.assertEqual(specs["Keyboard Mouse"], "Wired Keyboard + Wired Mouse")
        self.assertEqual(specs["Motherboard Ports"], "1 x HDMI,1 x DisplayPort")

    def test_old_category_labels_are_unchanged(self):
        specs, summary = _aio_directory_fields(OLD_PAIRS)
        self.assertEqual(summary, {
            "processor": "Intel Core i5 12400", "ram": "32GB DDR4",
            "storage": "1024 GB SATA SSD", "os": "Windows 11 Professional",
        })
        self.assertEqual(specs["Screen Size"], "22.87 to 24.8 inch")
        self.assertEqual(specs["WiFi Bluetooth"], "Wi-Fi 5 (802.11ac) + Bluetooth 4.2")
