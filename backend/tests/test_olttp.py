import olttp as T

INFO = """     PON    ONU SERIAL        ONLINE  ADMIN       ACTIVE   CONFIG  MATCH    LINE    SERVICE MANAGEMENT
NO.  ID     ID  NUMBER        STATUS  STATUS      STATUS   STATUS  STATUS   PROFILE PROFILE PROFILE
-----------------------------------------------------------------------------------------------------
1    1/1/1  0   TPLG-00000A01 online  activated   active   success match    1       1
5    1/1/1  4   TPLG-00000A05 offline activated   inactive failed  mismatch 1       1
"""
OPT = """      PON    ONU  SERIAL        ONLINE    ACTIVE    RX       TX       VCC       BIAS   TEMP
NO.   ID     ID   NUMBER        STATUS    STATUS    (dBm)    (dBm)    (mV)      (mA)   (C)
-----------------------------------------------------------------------------------------------
1    1/1/1  0    TPLG-00000A01 online    active    -17.67   1.53     3260.00   15.82  53.57
4    1/1/1  3    TPLG-00000A04 online    active    -25.53   2.41     3240.00   17.80  43.33
5    1/1/1  4    TPLG-00000A05 offline   inactive   -        -        -         -      -
"""


def test_ports_range_with_ellipsis():
    p = T.parse_ports("OLT#show ont info gpon\n (1/1/1-16),...,(1/2/1-16) - Unit/SlotID/PonPortID\n")
    assert len(p) == 32 and p[0] == (1, 1) and p[-1] == (2, 16)


def test_info_and_optical():
    r = T.parse_info(INFO)
    assert [(x["onu"], x["sn"], x["off"]) for x in r] == [(0, "TPLG00000A01", False), (4, "TPLG00000A05", True)]
    o = T.parse_optical(OPT)
    assert o[(1, 1, 3)]["rx"] == -25.53 and o[(1, 1, 0)]["tx"] == 1.53 and o[(1, 1, 4)]["rx"] is None
